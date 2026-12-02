// A long-running guest command with incremental output, modelled on Codex exec_command /
// write_stdin and Claude Code background shells: the caller waits a short while, and a command
// that has not finished keeps running as a job that can be polled, fed stdin and killed.
export const JOB_BUFFER_CHARS = 1024 * 1024;
export const JOB_RETURN_CHARS = 30000;
const HEAD_CHARS = 8000;

export class ExecJob {
  constructor({ id, command, cwd, user, proc, timeoutMs, interactive = false, now = () => Date.now() }) {
    Object.assign(this, { id, command, cwd, user, proc, timeoutMs, interactive, now });
    this.startedAt = now();
    this.finishedAt = null;
    this.status = 'running';
    this.exitCode = null;
    this.signal = null;
    this.error = undefined;
    this.killReason = null;
    this.text = '';
    this.base = 0; // Characters already dropped from the head of `text`.
    this.cursor = 0; // Absolute offset of the next character the caller has not seen.
    this.listeners = new Set();
    this.stdin = null;
    this.stdinClosed = false;
    if (interactive) this.stdin = proc.stdin.getWriter();
    else proc.stdin.getWriter().close().catch(() => {});
    if (!interactive) this.stdinClosed = true;
    this.timer = timeoutMs ? setTimeout(() => { this.killReason = 'timeout'; void this.terminate(true); }, timeoutMs) : null;
    this.done = Promise.all([this.drain(proc.stdout), this.drain(proc.stderr)])
      .then(() => proc.ended)
      .then(end => this.settle(end), error => { this.error = error?.message || String(error); this.status = this.killReason || 'failed'; })
      .finally(() => { clearTimeout(this.timer); this.finishedAt = this.now(); this.notify(); });
  }

  get finished() { return this.status !== 'running'; }
  get totalChars() { return this.base + this.text.length; }

  settle(end) {
    if (this.killReason) { this.status = this.killReason; }
    else if (end?.type === 'exit') this.status = 'exited';
    else if (end?.type === 'signal') this.status = 'killed';
    else this.status = end?.type === 'closed' ? 'killed' : 'lost';
    if (end?.type === 'exit') this.exitCode = end.code;
    if (end?.type === 'signal') this.signal = end.signal;
  }

  async drain(stream) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.append(decoder.decode(value, { stream: true }));
      }
      this.append(decoder.decode());
    } catch (error) {
      this.append(`\n[output stream error: ${error?.message || error}]\n`);
    } finally { try { reader.releaseLock(); } catch { /* Stream already closed. */ } }
  }

  append(chunk) {
    if (!chunk) return;
    this.text += chunk;
    if (this.text.length > JOB_BUFFER_CHARS) {
      const drop = this.text.length - JOB_BUFFER_CHARS;
      this.text = this.text.slice(drop);
      this.base += drop;
    }
    this.notify();
  }

  notify() { for (const listener of [...this.listeners]) listener(); }

  // Resolves when the job ends, the time runs out, or (with onOutput) new output has settled.
  wait(ms, { onOutput = false } = {}) {
    return new Promise(resolve => {
      let settle;
      const finish = () => { clearTimeout(deadline); clearTimeout(settle); this.listeners.delete(check); resolve(); };
      const deadline = setTimeout(finish, Math.max(0, ms));
      const check = () => {
        if (this.finished) finish();
        else if (onOutput && this.totalChars > this.cursor && !settle) settle = setTimeout(finish, 250);
      };
      this.listeners.add(check);
      check();
    });
  }

  // Output the caller has not seen. Very large deltas keep the start and end, so the agent can
  // see how it began and ended; full logs should be redirected to a file and read from there.
  take() {
    let start = this.cursor;
    let skipped = 0;
    if (start < this.base) { skipped = this.base - start; start = this.base; }
    let output = this.text.slice(start - this.base);
    let truncated = false;
    if (output.length > JOB_RETURN_CHARS) {
      const tail = JOB_RETURN_CHARS - HEAD_CHARS;
      skipped += output.length - JOB_RETURN_CHARS;
      output = `${output.slice(0, HEAD_CHARS)}\n[... ${output.length - JOB_RETURN_CHARS} characters omitted ...]\n${output.slice(-tail)}`;
      truncated = true;
    }
    this.cursor = this.totalChars;
    return { output, truncated: truncated || skipped > 0, skippedChars: skipped };
  }

  result() {
    const { output, truncated, skippedChars } = this.take();
    const running = !this.finished;
    return {
      jobId: this.id, status: this.status, running,
      exitCode: this.exitCode, signal: this.signal,
      output,
      ...(truncated ? { outputTruncated: true, skippedChars } : {}),
      ...(this.error ? { error: this.error } : {}),
      durationMs: (this.finishedAt || this.now()) - this.startedAt,
      ...(running ? { note: `Still running. Use sandbox_job with jobId "${this.id}" to read new output (action "read"), send stdin (action "write", needs interactive:true at start) or stop it (action "kill").` } : {}),
      ...(this.status === 'timeout' ? { note: `Killed after the ${this.timeoutMs} ms job timeout. Raise timeoutMs (max 3600000) or run it in the background.` } : {})
    };
  }

  info() {
    return {
      jobId: this.id, command: this.command.length > 200 ? this.command.slice(0, 200) + '…' : this.command,
      status: this.status, exitCode: this.exitCode, startedAt: this.startedAt, finishedAt: this.finishedAt,
      interactive: this.interactive, unreadChars: this.totalChars - this.cursor
    };
  }

  async write(data, { eof = false } = {}) {
    if (this.finished) throw new Error(`Job ${this.id} has already ${this.status}`);
    if (!this.stdin || this.stdinClosed) throw new Error('This job was started without interactive:true or its stdin is closed');
    if (data) await this.stdin.write(data);
    if (eof) { this.stdinClosed = true; await this.stdin.close(); }
  }

  // SIGTERM first, then SIGKILL, then hang up the process group if the program ignored both.
  async terminate(force = false) {
    if (this.finished) return;
    if (!this.killReason) this.killReason = 'killed';
    const attempt = async (signal, ms) => { try { this.proc.kill(signal); } catch { /* Already gone. */ } await this.wait(ms); };
    if (!force) await attempt('SIGTERM', 2500);
    if (!this.finished) await attempt('SIGKILL', 1500);
    if (!this.finished) { await this.proc.close().catch(() => {}); await this.wait(1000); }
  }
}

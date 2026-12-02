import { runSandboxOperation } from '../../../sandbox/client';

export const _execSandboxExec = args => runSandboxOperation('exec', args);
export const _execSandboxJob = args => runSandboxOperation('job', args);
export const _execSandboxReadFile = args => runSandboxOperation('read_file', args);
export const _execSandboxWriteFile = args => runSandboxOperation('write_file', args);

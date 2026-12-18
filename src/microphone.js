const button = document.getElementById("allow");
const status = document.getElementById("status");

button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach(track => track.stop());
    status.textContent = "授权成功，可以关闭此页并回到 TabPilot 按住录音。 / Microphone allowed. Close this tab and hold to record in TabPilot.";
  } catch {
    status.textContent = "无法访问麦克风，请检查 Chrome 和系统的麦克风权限。 / Check Chrome and system microphone permissions.";
    button.disabled = false;
  }
});

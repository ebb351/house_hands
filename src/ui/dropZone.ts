/** Calls `onVideo` when a video file is dropped anywhere on the page. */
export function installDropZone(root: HTMLElement, onVideo: (file: File) => void): void {
  const hint = document.createElement('div');
  hint.className = 'drop-hint';
  hint.textContent = 'Drop a video file to use it as the input';
  hint.hidden = true;
  root.append(hint);

  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
  let depth = 0;

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    hint.hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) hint.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    hint.hidden = true;
    const files = Array.from(e.dataTransfer?.files ?? []);
    const file = files.find((f) => f.type.startsWith('video/')) ?? files[0];
    if (file) onVideo(file);
  });
}

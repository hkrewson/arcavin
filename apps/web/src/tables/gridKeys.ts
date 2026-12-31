export type Position = [number, number];

export function destination(
  key: string,
  y: number,
  x: number,
  height: number,
  width: number,
  shift: boolean,
  edge: boolean,
  screen: number,
): Position | undefined {
  const last = height - 1,
    end = width - 1;
  switch (key) {
    case "Home":
      return [edge ? 0 : y, 0];
    case "End":
      return [edge ? last : y, end];
    case "ArrowUp":
      return [edge ? 0 : Math.max(0, y - 1), x];
    case "ArrowDown":
      return [edge ? last : Math.min(last, y + 1), x];
    case "ArrowLeft":
      return [y, edge ? 0 : Math.max(0, x - 1)];
    case "ArrowRight":
      return [y, edge ? end : Math.min(end, x + 1)];
    case "PageUp":
      return [Math.max(0, y - screen), x];
    case "PageDown":
      return [Math.min(last, y + screen), x];
    case "Tab": {
      const index = y * width + x + (shift ? -1 : 1);
      if (index >= 0 && index < height * width)
        return [Math.floor(index / width), index % width];
    }
  }
}

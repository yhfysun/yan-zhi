// 智造设计 · 2D 平面图片本地描线。
//
// 白底户型图优先提取暗线并细化成 1px 中心线，再生成等宽 SVG 描边。
// 照片类图片则回退 Canny 中心线，避免全局阈值把整张照片涂成黑块。

export interface LocalLineArtResult {
  svg: string;
  width: number;
  height: number;
  inkPixels: number;
}

interface Point {
  x: number;
  y: number;
}

interface SkeletonLink {
  index: number;
  direction: number;
}

const DIRECTION_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], [1, -1], [1, 0], [1, 1],
  [0, 1], [-1, 1], [-1, 0], [-1, -1],
];
const REVERSE_DIRECTION = [4, 5, 6, 7, 0, 1, 2, 3] as const;

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const value = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = value;
    sum += value;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] /= sum;
  return kernel;
}

function blurGray(source: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length - 1) >> 1;
  const temp = new Float32Array(width * height);
  const output = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let value = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const xx = Math.min(width - 1, Math.max(0, x + k));
        value += source[y * width + xx] * kernel[k + radius];
      }
      temp[y * width + x] = value;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let value = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const yy = Math.min(height - 1, Math.max(0, y + k));
        value += temp[yy * width + x] * kernel[k + radius];
      }
      output[y * width + x] = value;
    }
  }
  return output;
}

function normalizedGray(data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const output = new Float32Array(width * height);
  let sum = 0;
  for (let i = 0, j = 0; i < output.length; i += 1, j += 4) {
    const alpha = data[j + 3] / 255;
    const luminance = (
      (0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]) / 255
    ) * alpha + (1 - alpha);
    output[i] = luminance;
    sum += luminance;
  }
  const mean = sum / Math.max(1, output.length);
  if (mean < 0.46) {
    for (let i = 0; i < output.length; i += 1) output[i] = 1 - output[i];
  }
  return output;
}

function otsuThreshold(source: Float32Array): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < source.length; i += 1) {
    histogram[Math.max(0, Math.min(255, Math.round(source[i] * 255)))] += 1;
  }
  let totalSum = 0;
  for (let i = 0; i < 256; i += 1) totalSum += i * histogram[i];
  let backgroundWeight = 0;
  let backgroundSum = 0;
  let bestVariance = -1;
  let bestThreshold = 127;
  for (let threshold = 0; threshold < 256; threshold += 1) {
    backgroundWeight += histogram[threshold];
    if (!backgroundWeight) continue;
    const foregroundWeight = source.length - backgroundWeight;
    if (!foregroundWeight) break;
    backgroundSum += threshold * histogram[threshold];
    const backgroundMean = backgroundSum / backgroundWeight;
    const foregroundMean = (totalSum - backgroundSum) / foregroundWeight;
    const delta = backgroundMean - foregroundMean;
    const variance = backgroundWeight * foregroundWeight * delta * delta;
    if (variance > bestVariance) {
      bestVariance = variance;
      bestThreshold = threshold;
    }
  }
  return bestThreshold / 255;
}

function darkInkMask(source: Float32Array, width: number, height: number): {
  mask: Uint8Array;
  ratio: number;
} {
  const threshold = Math.min(0.84, Math.max(0.6, otsuThreshold(source) + 0.14));
  const mask = new Uint8Array(width * height);
  let count = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] < threshold) {
      mask[i] = 1;
      count += 1;
    }
  }
  return { mask, ratio: count / Math.max(1, mask.length) };
}

function cannyEdges(source: Float32Array, width: number, height: number): Uint8Array {
  const gx = new Float32Array(width * height);
  const gy = new Float32Array(width * height);
  const magnitude = new Float32Array(width * height);
  const direction = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const dx = -source[i - width - 1] + source[i - width + 1]
        - 2 * source[i - 1] + 2 * source[i + 1]
        - source[i + width - 1] + source[i + width + 1];
      const dy = -source[i - width - 1] - 2 * source[i - width] - source[i - width + 1]
        + source[i + width - 1] + 2 * source[i + width] + source[i + width + 1];
      gx[i] = dx;
      gy[i] = dy;
      magnitude[i] = Math.hypot(dx, dy);
      const angle = (Math.atan2(dy, dx) * 180 / Math.PI + 180) % 180;
      direction[i] = angle < 22.5 || angle >= 157.5 ? 0 : angle < 67.5 ? 1 : angle < 112.5 ? 2 : 3;
    }
  }
  const nonMax = new Float32Array(width * height);
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const i = y * width + x;
      let a = 0;
      let b = 0;
      if (direction[i] === 0) {
        a = magnitude[i - 1];
        b = magnitude[i + 1];
      } else if (direction[i] === 1) {
        a = magnitude[i - width + 1];
        b = magnitude[i + width - 1];
      } else if (direction[i] === 2) {
        a = magnitude[i - width];
        b = magnitude[i + width];
      } else {
        a = magnitude[i - width - 1];
        b = magnitude[i + width + 1];
      }
      if (magnitude[i] >= a && magnitude[i] >= b) nonMax[i] = magnitude[i];
    }
  }
  const edges = new Uint8Array(width * height);
  const stack: number[] = [];
  const low = 0.06;
  const high = 0.18;
  for (let i = 0; i < nonMax.length; i += 1) {
    if (nonMax[i] >= high) {
      edges[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % width;
    const y = (i / width) | 0;
    for (const [dx, dy] of DIRECTION_OFFSETS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (!edges[j] && nonMax[j] >= low) {
        edges[j] = 1;
        stack.push(j);
      }
    }
  }
  return edges;
}

/** Zhang-Suen 细化：把墙线、尺寸线和曲线压成 1px 中心线。 */
export function thinBinaryMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  const image = new Uint8Array(mask);
  const remove = new Int32Array(width * height);
  for (let iteration = 0; iteration < 96; iteration += 1) {
    let changed = false;
    for (let step = 0; step < 2; step += 1) {
      let removeCount = 0;
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const i = y * width + x;
          if (!image[i]) continue;
          const p2 = image[i - width] ? 1 : 0;
          const p3 = image[i - width + 1] ? 1 : 0;
          const p4 = image[i + 1] ? 1 : 0;
          const p5 = image[i + width + 1] ? 1 : 0;
          const p6 = image[i + width] ? 1 : 0;
          const p7 = image[i + width - 1] ? 1 : 0;
          const p8 = image[i - 1] ? 1 : 0;
          const p9 = image[i - width - 1] ? 1 : 0;
          const neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (neighbors < 2 || neighbors > 6) continue;
          const transitions = (
            (p2 === 0 && p3 === 1 ? 1 : 0)
            + (p3 === 0 && p4 === 1 ? 1 : 0)
            + (p4 === 0 && p5 === 1 ? 1 : 0)
            + (p5 === 0 && p6 === 1 ? 1 : 0)
            + (p6 === 0 && p7 === 1 ? 1 : 0)
            + (p7 === 0 && p8 === 1 ? 1 : 0)
            + (p8 === 0 && p9 === 1 ? 1 : 0)
            + (p9 === 0 && p2 === 1 ? 1 : 0)
          );
          if (transitions !== 1) continue;
          if (step === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) {
            continue;
          }
          remove[removeCount] = i;
          removeCount += 1;
        }
      }
      if (removeCount) {
        changed = true;
        for (let i = 0; i < removeCount; i += 1) image[remove[i]] = 0;
      }
    }
    if (!changed) break;
  }
  return image;
}

function linksOf(image: Uint8Array, width: number, height: number, index: number): SkeletonLink[] {
  const x = index % width;
  const y = (index / width) | 0;
  const links: SkeletonLink[] = [];
  for (let direction = 0; direction < DIRECTION_OFFSETS.length; direction += 1) {
    const [dx, dy] = DIRECTION_OFFSETS[direction];
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const next = ny * width + nx;
    if (!image[next]) continue;
    // 直角拐点同时存在横纵像素时，不再额外连一条对角捷径，避免三角分叉。
    if (dx !== 0 && dy !== 0) {
      const horizontal = image[y * width + (x + dx)];
      const vertical = image[(y + dy) * width + x];
      if (horizontal || vertical) continue;
    }
    links.push({ index: next, direction });
  }
  return links;
}

function removeSmallSkeletonComponents(
  image: Uint8Array,
  width: number,
  height: number,
  minimumSpan: number,
  minimumPixels: number,
): number {
  const visited = new Uint8Array(image.length);
  const stack: number[] = [];
  const component: number[] = [];
  let kept = 0;
  for (let start = 0; start < image.length; start += 1) {
    if (!image[start] || visited[start]) continue;
    component.length = 0;
    stack.length = 0;
    stack.push(start);
    visited[start] = 1;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    while (stack.length) {
      const index = stack.pop() as number;
      component.push(index);
      const x = index % width;
      const y = (index / width) | 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      for (const link of linksOf(image, width, height, index)) {
        if (!visited[link.index]) {
          visited[link.index] = 1;
          stack.push(link.index);
        }
      }
    }
    const span = Math.max(maxX - minX + 1, maxY - minY + 1);
    if (component.length < minimumPixels || span < minimumSpan) {
      for (const index of component) image[index] = 0;
    } else {
      kept += component.length;
    }
  }
  return kept;
}

function simplifyPolyline(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const toleranceSq = tolerance * tolerance;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop() as [number, number];
    const a = points[start];
    const b = points[end];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    let maximum = -1;
    let split = -1;
    for (let i = start + 1; i < end; i += 1) {
      const p = points[i];
      let distanceSq: number;
      if (!lengthSq) {
        distanceSq = (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
      } else {
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
        const px = a.x + t * dx;
        const py = a.y + t * dy;
        distanceSq = (p.x - px) ** 2 + (p.y - py) ** 2;
      }
      if (distanceSq > maximum) {
        maximum = distanceSq;
        split = i;
      }
    }
    if (maximum > toleranceSq && split > start && split < end) {
      keep[split] = 1;
      stack.push([start, split], [split, end]);
    }
  }
  return points.filter((_, index) => keep[index] === 1);
}

function polylineLength(points: Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return length;
}

/** 把细化后的骨架按中心线折线输出，fill=none，避免轮廓填黑。 */
export function traceSkeletonToSvgPath(
  skeleton: Uint8Array,
  width: number,
  height: number,
): string {
  const degree = new Uint8Array(skeleton.length);
  for (let i = 0; i < skeleton.length; i += 1) {
    if (skeleton[i]) degree[i] = linksOf(skeleton, width, height, i).length;
  }
  const used = new Uint8Array(skeleton.length);
  const polylines: Point[][] = [];
  const pointOf = (index: number): Point => ({
    x: (index % width) + 0.5,
    y: ((index / width) | 0) + 0.5,
  });
  const traceFrom = (start: number, first: SkeletonLink): void => {
    const points: Point[] = [pointOf(start)];
    let current = start;
    let link: SkeletonLink | undefined = first;
    let guard = 0;
    while (link && guard < skeleton.length) {
      guard += 1;
      used[current] |= 1 << link.direction;
      const next: number = link.index;
      used[next] |= 1 << REVERSE_DIRECTION[link.direction];
      points.push(pointOf(next));
      if (degree[next] !== 2) break;
      const outgoing: SkeletonLink | undefined = linksOf(skeleton, width, height, next)
        .find((candidate) => !(used[next] & (1 << candidate.direction)));
      if (!outgoing) break;
      current = next;
      link = outgoing;
    }
    if (points.length >= 2) polylines.push(points);
  };

  for (let i = 0; i < skeleton.length; i += 1) {
    if (!skeleton[i] || degree[i] === 2) continue;
    for (const link of linksOf(skeleton, width, height, i)) {
      if (!(used[i] & (1 << link.direction))) traceFrom(i, link);
    }
  }
  for (let i = 0; i < skeleton.length; i += 1) {
    if (!skeleton[i]) continue;
    while (true) {
      const link = linksOf(skeleton, width, height, i)
        .find((candidate) => !(used[i] & (1 << candidate.direction)));
      if (!link) break;
      traceFrom(i, link);
    }
  }

  const longSide = Math.max(width, height);
  const tolerance = longSide > 1200 ? 1.15 : 0.85;
  const minimumLength = Math.max(3, longSide * 0.003);
  const paths: string[] = [];
  for (const source of polylines) {
    if (polylineLength(source) < minimumLength) continue;
    const points = simplifyPolyline(source, tolerance);
    if (points.length < 2) continue;
    const commands = points.map((point, index) => (
      `${index ? 'L' : 'M'}${point.x} ${point.y}`
    ));
    paths.push(commands.join(''));
  }
  return paths.join('');
}

export function createLocalFloorplanLineArt(imageData: ImageData): LocalLineArtResult | null {
  const { width, height, data } = imageData;
  if (!width || !height || data.length < width * height * 4) return null;
  const gray = normalizedGray(data, width, height);
  const maskInfo = darkInkMask(gray, width, height);
  let binary: Uint8Array;
  if (maskInfo.ratio >= 0.0015 && maskInfo.ratio <= 0.32) {
    binary = thinBinaryMask(maskInfo.mask, width, height);
  } else {
    const smoothed = blurGray(gray, width, height, 1.05);
    binary = thinBinaryMask(cannyEdges(smoothed, width, height), width, height);
  }

  const longSide = Math.max(width, height);
  const minimumSpan = Math.max(8, Math.round(longSide * 0.006));
  const minimumPixels = Math.max(8, Math.round(longSide * 0.006));
  const inkPixels = removeSmallSkeletonComponents(
    binary,
    width,
    height,
    minimumSpan,
    minimumPixels,
  );
  if (!inkPixels) return null;
  const path = traceSkeletonToSvgPath(binary, width, height);
  if (!path) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="2D 平面线稿">`
    + `<rect width="${width}" height="${height}" fill="#ffffff"/>`
    + `<path d="${path}" fill="none" stroke="#111827" stroke-width="1.8" `
    + 'stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
    + '</svg>';
  return { svg, width, height, inkPixels };
}

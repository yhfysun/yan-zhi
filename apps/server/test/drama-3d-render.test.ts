import { describe, expect, it } from 'vitest';
import { decodeDramaRenderDataUrl } from '../src/services/drama-3d';

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';

describe('drama 3D scene render storage', () => {
  it('decodes a PNG still with a verified file signature', () => {
    const decoded = decodeDramaRenderDataUrl(`data:image/png;base64,${PNG_1PX}`, 'still');
    expect(decoded.mime).toBe('image/png');
    expect(decoded.extension).toBe('.png');
    expect(decoded.buffer.length).toBeGreaterThan(20);
    expect(decoded.buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('rejects fake image data even when the MIME prefix looks valid', () => {
    expect(() => decodeDramaRenderDataUrl(
      `data:image/png;base64,${Buffer.from('not-a-png').toString('base64')}`,
      'still',
    )).toThrow('PNG');
  });

  it('requires WebM video bytes for turntable previs exports', () => {
    expect(() => decodeDramaRenderDataUrl(
      `data:video/webm;base64,${Buffer.from('not-webm').toString('base64')}`,
      'previs',
    )).toThrow('WebM');
  });

  it('accepts the codec-qualified WebM Data URL emitted by MediaRecorder', () => {
    const webm = Buffer.concat([
      Buffer.from('1a45dfa3', 'hex'),
      Buffer.from('screen-studio-previs'),
    ]);
    const decoded = decodeDramaRenderDataUrl(
      `data:video/webm;codecs=vp9;base64,${webm.toString('base64')}`,
      'previs',
    );
    expect(decoded.mime).toBe('video/webm');
    expect(decoded.extension).toBe('.webm');
  });
});

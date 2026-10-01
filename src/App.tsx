"use client";
/* eslint-disable @next/next/no-img-element -- local blob previews cannot use the hosted image optimizer */

import { ChangeEvent, useEffect, useRef, useState } from "react";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";

const OUTPUT_SIZE = 2048;
const VIDEO_SECONDS = 180;
const VIDEO_FPS = 24;
const TOTAL_TURNS = 2;
const ALPHA_SAMPLE_SIZE = 512;
const SEAM_OVERLAP = 4;

type UploadKey = "inner" | "middle" | "artwork";
type UploadValue = { file: File; url: string } | null;
type Uploads = Record<UploadKey, UploadValue>;
type Layers = { outer: HTMLCanvasElement; middle: HTMLCanvasElement; inner: HTMLCanvasElement };

const uploadDetails: Array<{ key: UploadKey; number: string; title: string; hint: string }> = [
  { key: "inner", number: "01", title: "Inner circle frame", hint: "Transparent PNG · opaque center" },
  { key: "middle", number: "02", title: "Middle ring frame", hint: "Transparent PNG · center + middle" },
  { key: "artwork", number: "03", title: "Artwork", hint: "PNG or JPG · square works best" },
];

function makeCanvas(size = OUTPUT_SIZE) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

async function imageFromFile(file: File) {
  return createImageBitmap(file);
}

type AlphaBounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  coverage: number;
};

function analyzeAlpha(source: ImageBitmap): AlphaBounds {
  const sample = makeCanvas(ALPHA_SAMPLE_SIZE);
  const context = sample.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0, ALPHA_SAMPLE_SIZE, ALPHA_SAMPLE_SIZE);
  const pixels = context.getImageData(0, 0, ALPHA_SAMPLE_SIZE, ALPHA_SAMPLE_SIZE).data;
  const rows = new Uint16Array(ALPHA_SAMPLE_SIZE);
  const columns = new Uint16Array(ALPHA_SAMPLE_SIZE);
  let visiblePixels = 0;

  for (let y = 0; y < ALPHA_SAMPLE_SIZE; y += 1) {
    for (let x = 0; x < ALPHA_SAMPLE_SIZE; x += 1) {
      if (pixels[(y * ALPHA_SAMPLE_SIZE + x) * 4 + 3] > 16) {
        rows[y] += 1;
        columns[x] += 1;
        visiblePixels += 1;
      }
    }
  }

  const minimumRun = 2;
  let left = 0;
  let right = ALPHA_SAMPLE_SIZE - 1;
  let top = 0;
  let bottom = ALPHA_SAMPLE_SIZE - 1;
  while (left < ALPHA_SAMPLE_SIZE && columns[left] < minimumRun) left += 1;
  while (right >= 0 && columns[right] < minimumRun) right -= 1;
  while (top < ALPHA_SAMPLE_SIZE && rows[top] < minimumRun) top += 1;
  while (bottom >= 0 && rows[bottom] < minimumRun) bottom -= 1;

  if (left > right || top > bottom) {
    return { left: 0, top: 0, right: 0, bottom: 0, coverage: 0 };
  }

  const padding = 1 / ALPHA_SAMPLE_SIZE;
  return {
    left: Math.max(0, left / ALPHA_SAMPLE_SIZE - padding),
    top: Math.max(0, top / ALPHA_SAMPLE_SIZE - padding),
    right: Math.min(1, (right + 1) / ALPHA_SAMPLE_SIZE + padding),
    bottom: Math.min(1, (bottom + 1) / ALPHA_SAMPLE_SIZE + padding),
    coverage: visiblePixels / (ALPHA_SAMPLE_SIZE * ALPHA_SAMPLE_SIZE),
  };
}

type FrameMetrics = {
  coverage: number;
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
};

function frameMetricsFromMask(source: ImageBitmap): FrameMetrics {
  const bounds = analyzeAlpha(source);
  return {
    coverage: bounds.coverage,
    centerX: (bounds.left + bounds.right) / 2,
    centerY: (bounds.top + bounds.bottom) / 2,
    radiusX: (bounds.right - bounds.left) / 2,
    radiusY: (bounds.bottom - bounds.top) / 2,
  };
}

function makeCircleMask(radius: number) {
  const canvas = makeCanvas();
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.beginPath();
  context.arc(OUTPUT_SIZE / 2, OUTPUT_SIZE / 2, Math.max(1, radius), 0, Math.PI * 2);
  context.fill();
  return canvas;
}

function artworkTransform(
  source: ImageBitmap,
  innerFrame: FrameMetrics,
  middleFrame: FrameMetrics,
) {
  const bounds = analyzeAlpha(source);
  const centerRatioX = (innerFrame.centerX + middleFrame.centerX) / 2;
  const centerRatioY = (innerFrame.centerY + middleFrame.centerY) / 2;
  const centerX = centerRatioX * source.width;
  const centerY = centerRatioY * source.height;
  const half = OUTPUT_SIZE / 2;
  const visibleLeft = bounds.left * source.width;
  const visibleRight = bounds.right * source.width;
  const visibleTop = bounds.top * source.height;
  const visibleBottom = bounds.bottom * source.height;
  const scale = Math.max(
    half / Math.max(1, centerX - visibleLeft),
    half / Math.max(1, visibleRight - centerX),
    half / Math.max(1, centerY - visibleTop),
    half / Math.max(1, visibleBottom - centerY),
  );

  return { centerX, centerY, scale };
}

function drawArtworkAroundFrames(
  context: CanvasRenderingContext2D,
  source: ImageBitmap,
  transform: ReturnType<typeof artworkTransform>,
) {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.save();
  context.translate(OUTPUT_SIZE / 2, OUTPUT_SIZE / 2);
  context.scale(transform.scale, transform.scale);
  context.translate(-transform.centerX, -transform.centerY);
  context.drawImage(source, 0, 0);
  context.restore();
}

function maskArtwork(artwork: HTMLCanvasElement, include: HTMLCanvasElement, exclude?: HTMLCanvasElement) {
  const layer = makeCanvas();
  const context = layer.getContext("2d")!;
  context.drawImage(artwork, 0, 0);
  context.globalCompositeOperation = "destination-in";
  context.drawImage(include, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  if (exclude) {
    context.globalCompositeOperation = "destination-out";
    context.drawImage(exclude, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  }
  context.globalCompositeOperation = "source-over";
  return layer;
}

async function prepareLayers(uploads: Uploads) {
  if (!uploads.inner || !uploads.middle || !uploads.artwork) throw new Error("Add all three files first.");
  const [innerImage, middleImage, artworkImage] = await Promise.all([
    imageFromFile(uploads.inner.file),
    imageFromFile(uploads.middle.file),
    imageFromFile(uploads.artwork.file),
  ]);

  let innerMetrics = frameMetricsFromMask(innerImage);
  let middleMetrics = frameMetricsFromMask(middleImage);
  if (innerMetrics.coverage < 0.01 || middleMetrics.coverage < 0.01) {
    innerImage.close(); middleImage.close(); artworkImage.close();
    throw new Error("The frame PNGs need opaque shapes on a transparent background.");
  }

  let note = "The artwork was centered and scaled around your frame positions so every ring meets cleanly.";
  if (innerMetrics.radiusX + innerMetrics.radiusY > middleMetrics.radiusX + middleMetrics.radiusY) {
    [innerMetrics, middleMetrics] = [middleMetrics, innerMetrics];
    note = "The smaller frame was used for the inner circle, then the artwork was centered around both frames.";
  }

  const transform = artworkTransform(artworkImage, innerMetrics, middleMetrics);
  let innerRadius = (
    innerMetrics.radiusX * artworkImage.width + innerMetrics.radiusY * artworkImage.height
  ) / 2 * transform.scale;
  let middleRadius = (
    middleMetrics.radiusX * artworkImage.width + middleMetrics.radiusY * artworkImage.height
  ) / 2 * transform.scale;
  if (Math.abs(middleRadius - innerRadius) < OUTPUT_SIZE * 0.015) {
    innerRadius = middleRadius * 0.43;
    note = "The two frames look alike, so a smaller inner circle was estimated before centering the artwork.";
  }

  middleRadius = Math.min(OUTPUT_SIZE / 2 - 8, Math.max(OUTPUT_SIZE * 0.18, middleRadius));
  innerRadius = Math.min(middleRadius - 24, Math.max(OUTPUT_SIZE * 0.06, innerRadius));

  const outerMask = makeCircleMask(OUTPUT_SIZE / 2 - 1);
  const outerCutout = makeCircleMask(middleRadius - SEAM_OVERLAP);
  const middleMask = makeCircleMask(middleRadius + SEAM_OVERLAP);
  const middleCutout = makeCircleMask(innerRadius - SEAM_OVERLAP);
  const innerMask = makeCircleMask(innerRadius + SEAM_OVERLAP);

  const artwork = makeCanvas();
  const artworkContext = artwork.getContext("2d")!;
  artworkContext.fillStyle = "#000";
  artworkContext.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  drawArtworkAroundFrames(artworkContext, artworkImage, transform);

  const layers = {
    outer: maskArtwork(artwork, outerMask, outerCutout),
    middle: maskArtwork(artwork, middleMask, middleCutout),
    inner: maskArtwork(artwork, innerMask),
  };

  innerImage.close(); middleImage.close(); artworkImage.close();
  return { layers, note };
}

function drawRotated(context: CanvasRenderingContext2D, layer: HTMLCanvasElement, angle: number, size: number) {
  context.save();
  context.translate(size / 2, size / 2);
  context.rotate(angle);
  context.drawImage(layer, -size / 2, -size / 2, size, size);
  context.restore();
}

function drawFrame(context: CanvasRenderingContext2D, layers: Layers, seconds: number, size: number) {
  const progress = seconds / VIDEO_SECONDS;
  const clockwise = progress * TOTAL_TURNS * Math.PI * 2;
  const counterClockwise = -clockwise;
  context.fillStyle = "#000";
  context.fillRect(0, 0, size, size);
  drawRotated(context, layers.outer, clockwise, size);
  drawRotated(context, layers.middle, counterClockwise, size);
  drawRotated(context, layers.inner, clockwise, size);
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function chooseEncoderConfig(width: number, height: number, fps: number) {
  const base = { width, height, bitrate: 8_000_000, framerate: fps, hardwareAcceleration: "prefer-hardware" as const, latencyMode: "quality" as const, avc: { format: "avc" as const } };
  for (const codec of ["avc1.640033", "avc1.4d0033", "avc1.420033"]) {
    const config: VideoEncoderConfig = { ...base, codec };
    const support = await VideoEncoder.isConfigSupported(config);
    if (support.supported) return config;
  }
  throw new Error("This browser cannot create a 2048 × 2048 MP4. Try the latest Chrome or Edge.");
}

export default function Home() {
  const [uploads, setUploads] = useState<Uploads>({ inner: null, middle: null, artwork: null });
  const [layers, setLayers] = useState<Layers | null>(null);
  const [message, setMessage] = useState("Add the three files to begin.");
  const [warning, setWarning] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [download, setDownload] = useState<{ url: string; size: number } | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!uploads.inner || !uploads.middle || !uploads.artwork) return;
    let active = true;
    prepareLayers(uploads)
      .then((result) => {
        if (!active) return;
        setLayers(result.layers);
        setWarning(result.note);
        setMessage("Ready to make your video.");
      })
      .catch((error: Error) => {
        if (!active) return;
        setLayers(null);
        setWarning("");
        setMessage(error.message);
      });
    return () => { active = false; };
  }, [uploads]);

  useEffect(() => {
    if (!layers || !previewRef.current) return;
    const canvas = previewRef.current;
    const context = canvas.getContext("2d")!;
    const start = performance.now();
    let frame = 0;
    let previous = 0;
    const animate = (now: number) => {
      if (now - previous > 33) {
        drawFrame(context, layers, ((now - start) / 1000) % VIDEO_SECONDS, canvas.width);
        previous = now;
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [layers]);

  const handleFile = (key: UploadKey) => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setLayers(null);
    setWarning("");
    setMessage("Checking your files…");
    setDownload((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
    setUploads((current) => {
      if (current[key]) URL.revokeObjectURL(current[key]!.url);
      return { ...current, [key]: { file, url: URL.createObjectURL(file) } };
    });
  };

  const cancelGeneration = () => {
    cancelledRef.current = true;
    setMessage("Stopping after the current frame…");
  };

  const generateVideo = async () => {
    if (!layers || isGenerating) return;
    if (!("VideoEncoder" in window)) {
      setMessage("This browser cannot create the video. Try the latest Chrome or Edge.");
      return;
    }

    cancelledRef.current = false;
    setIsGenerating(true);
    setProgress(0);
    setMessage("Starting the video… Keep this tab open.");
    if (download) {
      URL.revokeObjectURL(download.url);
      setDownload(null);
    }

    const quickTest = new URLSearchParams(window.location.search).has("quick-test");
    const width = quickTest ? 512 : OUTPUT_SIZE;
    const height = width;
    const duration = quickTest ? 2 : VIDEO_SECONDS;
    const fps = quickTest ? 12 : VIDEO_FPS;
    const totalFrames = Math.round(duration * fps);
    const canvas = makeCanvas(width);
    const context = canvas.getContext("2d", { alpha: false })!;

    try {
      const config = await chooseEncoderConfig(width, height, fps);
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: { codec: "avc", width, height },
        fastStart: "in-memory",
        firstTimestampBehavior: "offset",
      });
      let encoderFailure: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk, metadata) => muxer.addVideoChunk(chunk, metadata),
        error: (error) => { encoderFailure = error; },
      });
      encoder.configure(config);

      for (let index = 0; index < totalFrames; index += 1) {
        if (cancelledRef.current) throw new DOMException("Generation cancelled", "AbortError");
        if (encoderFailure) throw encoderFailure;
        const seconds = (index / fps) * (VIDEO_SECONDS / duration);
        drawFrame(context, layers, seconds, width);
        const timestamp = Math.round((index / fps) * 1_000_000);
        const videoFrame = new VideoFrame(canvas, { timestamp, duration: Math.round(1_000_000 / fps) });
        encoder.encode(videoFrame, { keyFrame: index % (fps * 4) === 0 });
        videoFrame.close();

        if (encoder.encodeQueueSize > 5) {
          await new Promise<void>((resolve) => encoder.addEventListener("dequeue", () => resolve(), { once: true }));
        }
        if (index % 8 === 0 || index === totalFrames - 1) {
          const nextProgress = Math.round(((index + 1) / totalFrames) * 100);
          setProgress(nextProgress);
          setMessage(`Building your video… ${nextProgress}%`);
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      }

      await encoder.flush();
      encoder.close();
      if (encoderFailure) throw encoderFailure;
      muxer.finalize();

      const blob = new Blob([target.buffer], { type: "video/mp4" });
      const url = URL.createObjectURL(blob);
      setDownload({ url, size: blob.size });
      setProgress(100);
      setMessage(`Done — your ${formatBytes(blob.size)} video is ready.`);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "dome-motion-3-minute.mp4";
      anchor.click();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setProgress(0);
        setMessage("Generation stopped. Your artwork is still ready.");
      } else {
        const reason = error instanceof Error ? error.message : "Something went wrong while making the video.";
        setMessage(reason);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const ready = Boolean(layers);

  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="Dome Motion home">
          <span className="brand-mark" aria-hidden="true" />
          Dome Motion
        </a>
        <p>Artwork animator</p>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow">For the planetarium</p>
          <h1>Turn one artwork into a gentle, moving dome.</h1>
          <p className="intro">
            Add two frame masks and your finished artwork. The outer ring and inner
            circle move clockwise while the middle ring moves the other way.
          </p>
          <div className="spec-row" aria-label="Video details">
            <span>3 minutes</span>
            <span>2048 × 2048 MP4</span>
            <span>Gentle 90-second turns</span>
            <span>Artwork centered to frames</span>
          </div>
        </div>

        <div className={`preview-shell ${ready ? "has-artwork" : ""}`}>
          <canvas ref={previewRef} width="640" height="640" aria-label="Animated preview" />
          {!ready && (
            <div className="preview-placeholder" aria-hidden="true">
              <div className="orbit orbit-outer" />
              <div className="orbit orbit-middle" />
              <div className="orbit orbit-inner" />
              <span>Preview</span>
            </div>
          )}
          <div className="preview-label"><span className="live-dot" /> Live preview</div>
        </div>
      </section>

      <section className="maker" aria-labelledby="upload-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Three files, one video</p>
            <h2 id="upload-heading">Add your layers</h2>
          </div>
          <p>Frame PNGs set the cut positions. The artwork is centered and scaled around them so neighboring rings meet without gaps.</p>
        </div>

        <div className="upload-grid">
          {uploadDetails.map((upload) => {
            const value = uploads[upload.key];
            return (
              <label className={`upload-card ${value ? "is-filled" : ""}`} key={upload.key}>
                <input
                  type="file"
                  accept={upload.key === "artwork" ? "image/png,image/jpeg,image/webp" : "image/png"}
                  onChange={handleFile(upload.key)}
                  aria-label={`Choose ${upload.title}`}
                  disabled={isGenerating}
                />
                {value && <img src={value.url} alt="" />}
                <span className="upload-shade" />
                <span className="upload-number">{upload.number}</span>
                <span className="upload-action" aria-hidden="true">{value ? "Change" : "+"}</span>
                <strong>{upload.title}</strong>
                <small>{value ? `${value.file.name} · ${formatBytes(value.file.size)}` : upload.hint}</small>
              </label>
            );
          })}
        </div>

        {warning && <p className="warning" role="status">{warning}</p>}

        <div className="generation-panel">
          <div className="generation-status" aria-live="polite">
            <div className="status-row">
              <strong>{message}</strong>
              {isGenerating && <span>{progress}%</span>}
            </div>
            <div className="progress-track" aria-hidden="true">
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>

          <button className="generate-button" type="button" onClick={generateVideo} disabled={!ready || isGenerating}>
            {isGenerating ? "Generating video…" : "Generate and download"}
          </button>
          {isGenerating && <button className="cancel-button" type="button" onClick={cancelGeneration}>Stop</button>}
          {download && !isGenerating && (
            <a className="download-again" href={download.url} download="dome-motion-3-minute.mp4">
              Download again · {formatBytes(download.size)}
            </a>
          )}
        </div>
        <p className="privacy-note">Keep this tab open while the video is being made. It may take several minutes.</p>
      </section>

      <footer>
        <p>Dome Motion</p>
        <p>Made for classrooms, art rooms, and planetariums.</p>
      </footer>
    </main>
  );
}

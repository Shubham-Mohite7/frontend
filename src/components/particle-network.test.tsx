import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ParticleNetwork } from './particle-network';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ChangeListener = (e: MediaQueryListEvent) => void;

function createMockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<ChangeListener>();

  const addEventListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
    if (type === 'change' && typeof listener === 'function') {
      listeners.add(listener as ChangeListener);
    }
  });

  const removeEventListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
    if (type === 'change' && typeof listener === 'function') {
      listeners.delete(listener as ChangeListener);
    }
  });

  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener,
    removeEventListener,
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;

  function emitChange(nextMatches: boolean) {
    matches = nextMatches;
    const event = {
      matches: nextMatches,
      media: '(prefers-reduced-motion: reduce)',
    } as MediaQueryListEvent;
    for (const listener of listeners) {
      listener(event);
    }
  }

  return { mediaQueryList, addEventListener, removeEventListener, emitChange, listeners };
}

describe('ParticleNetwork prefers-reduced-motion (#496)', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafCallback: FrameRequestCallback | null;
  let rafMock: ReturnType<typeof vi.fn<typeof requestAnimationFrame>>;
  let cafMock: ReturnType<typeof vi.fn<typeof cancelAnimationFrame>>;
  let disconnectMock: ReturnType<typeof vi.fn>;
  let observeMock: ReturnType<typeof vi.fn>;
  let nextFrameId: number;

  const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalRaf = window.requestAnimationFrame;
  const originalCaf = window.cancelAnimationFrame;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    rafCallback = null;
    nextFrameId = 1;

    rafMock = vi.fn<typeof requestAnimationFrame>((cb) => {
      rafCallback = cb;
      return nextFrameId++;
    });
    cafMock = vi.fn<typeof cancelAnimationFrame>(() => {
      rafCallback = null;
    });
    window.requestAnimationFrame = rafMock;
    window.cancelAnimationFrame = cafMock;

    observeMock = vi.fn();
    disconnectMock = vi.fn();
    class MockResizeObserver {
      observe = observeMock;
      unobserve = vi.fn();
      disconnect = disconnectMock;
    }
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: MockResizeObserver,
    });

    const ctx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 0,
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ctx) as unknown as typeof originalGetContext;
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();

    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', originalMatchMedia);
    } else {
      delete (window as unknown as Record<string, unknown>).matchMedia;
    }

    if (originalResizeObserver) {
      Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver);
    } else {
      delete (globalThis as unknown as Record<string, unknown>).ResizeObserver;
    }

    HTMLCanvasElement.prototype.getContext = originalGetContext;
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCaf;
    vi.restoreAllMocks();
  });

  it('starts animating when reduced motion is off and stops when enabled dynamically', () => {
    const mq = createMockMatchMedia(false);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => mq.mediaQueryList),
    });

    act(() => {
      root.render(<ParticleNetwork />);
    });

    expect(mq.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(rafMock).toHaveBeenCalledTimes(1);

    mq.emitChange(true);

    expect(cafMock).toHaveBeenCalledTimes(1);
    expect(cafMock).toHaveBeenCalledWith(1);
    expect(rafCallback).toBeNull();
  });

  it('does not start animating when reduced motion is initially enabled, and starts when disabled', () => {
    const mq = createMockMatchMedia(true);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => mq.mediaQueryList),
    });

    act(() => {
      root.render(<ParticleNetwork />);
    });

    expect(mq.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(rafMock).not.toHaveBeenCalled();

    mq.emitChange(false);

    expect(rafMock).toHaveBeenCalledTimes(1);
    expect(rafCallback).not.toBeNull();

    // Advance one frame, then turn reduced motion back on.
    const cb = rafCallback!;
    cb(16);
    expect(rafMock).toHaveBeenCalledTimes(2);

    mq.emitChange(true);
    expect(cafMock).toHaveBeenCalledWith(2);
  });

  it('does not schedule a duplicate animation loop when reduced motion stays disabled', () => {
    const mq = createMockMatchMedia(false);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => mq.mediaQueryList),
    });

    act(() => {
      root.render(<ParticleNetwork />);
    });

    expect(rafMock).toHaveBeenCalledTimes(1);

    mq.emitChange(false);

    expect(rafMock).toHaveBeenCalledTimes(1);
  });

  it('cancels frame id 0 when reduced motion is enabled', () => {
    nextFrameId = 0;
    const mq = createMockMatchMedia(false);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => mq.mediaQueryList),
    });

    act(() => {
      root.render(<ParticleNetwork />);
    });

    expect(rafMock).toHaveBeenCalledTimes(1);

    mq.emitChange(true);

    expect(cafMock).toHaveBeenCalledWith(0);
  });

  it('removes the change listener, disconnects ResizeObserver, and cancels animation on unmount', () => {
    const mq = createMockMatchMedia(false);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => mq.mediaQueryList),
    });

    act(() => {
      root.render(<ParticleNetwork />);
    });

    const registeredHandler = mq.addEventListener.mock.calls[0][1];

    act(() => {
      root.unmount();
    });
    // Recreate root for afterEach unmount to be a no-op.
    root = createRoot(host);

    expect(cafMock).toHaveBeenCalledWith(1);
    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(mq.removeEventListener).toHaveBeenCalledWith('change', registeredHandler);
  });
});

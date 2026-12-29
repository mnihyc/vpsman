import {
  readCurrentSessionCredentials,
  readSessionCredentials,
  subscribeSessionCredentials,
  type AuthSession,
} from "../../../authSession";

export type SocketLike = Pick<
  WebSocket,
  "addEventListener" | "close" | "readyState" | "send"
>;

/** The browser, or a stand-in for tests. */
export type TerminalStreamEnvironment = {
  cancelFrame: (handle: number) => void;
  clearTimer: (handle: number) => void;
  credentials: {
    current: (session: AuthSession) => Promise<{ accessToken: string } | null>;
    known: (session: AuthSession) => boolean;
    subscribe: (session: AuthSession, listener: () => void) => () => void;
  };
  openSocket: (path: string) => SocketLike;
  requestFrame: (callback: () => void) => number;
  setTimer: (callback: () => void, milliseconds: number) => number;
};

export const SOCKET_CONNECTING = 0;
export const SOCKET_OPEN = 1;

export const browserEnvironment: TerminalStreamEnvironment = {
  cancelFrame: (handle) => window.cancelAnimationFrame(handle),
  clearTimer: (handle) => window.clearTimeout(handle),
  credentials: {
    current: readCurrentSessionCredentials,
    known: (session) => readSessionCredentials(session) !== null,
    subscribe: subscribeSessionCredentials,
  },
  openSocket: (path) => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return new WebSocket(`${protocol}//${window.location.host}${path}`);
  },
  requestFrame: (callback) => window.requestAnimationFrame(callback),
  setTimer: (callback, milliseconds) =>
    window.setTimeout(callback, milliseconds),
};

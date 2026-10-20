declare module '@novnc/novnc/lib/rfb' {
  export interface RFBCredentials {
    username?: string;
    password?: string;
    target?: string;
  }

  export interface RFBOptions {
    shared?: boolean;
    credentials?: RFBCredentials;
    repeaterID?: string;
    wsProtocols?: string[];
  }

  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string | WebSocket, options?: RFBOptions);
    viewOnly: boolean;
    focusOnClick: boolean;
    clipViewport: boolean;
    dragViewport: boolean;
    scaleViewport: boolean;
    resizeSession: boolean;
    showDotCursor: boolean;
    background: string;
    qualityLevel: number;
    compressionLevel: number;
    readonly capabilities: { power: boolean };
    disconnect(): void;
    sendCredentials(credentials: RFBCredentials): void;
    sendKey(keysym: number, code: string | null, down?: boolean): void;
    sendCtrlAltDel(): void;
    focus(): void;
    blur(): void;
    machineShutdown(): void;
    machineReboot(): void;
    machineReset(): void;
    clipboardPasteFrom(text: string): void;
  }
}

declare module '@novnc/novnc/lib/util/logging' {
  export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'none';
  export function initLogging(level?: LogLevel): void;
}

declare module '@novnc/novnc/lib/encodings' {
  export const encodings: {
    encodingRaw: number;
    encodingCopyRect: number;
    encodingHextile: number;
    pseudoEncodingDesktopSize: number;
    [name: string]: number;
  };
}

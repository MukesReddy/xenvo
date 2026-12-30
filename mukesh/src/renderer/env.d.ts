import type { MukeshBridge } from '../shared/ipc';

declare global {
  interface Window {
    mukesh: MukeshBridge;
    mukeshIndicator?: {
      onStatus: (handler: (status: unknown) => void) => () => void;
    };
  }
}

export {};

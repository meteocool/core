import { echoNear } from "./echoNear";
import type { EchoNear, EchoReach } from "./echoNear";

/** Where the echo near each block of a volume is worked out, off the page's thread; see echoNearJobs.ts. */

export interface NearJob {
  id: number;
  echo: Uint8Array;
  dims: [number, number, number];
  extentKm: [number, number, number];
  reach: EchoReach;
}

export interface NearReply {
  id: number;
  near: EchoNear;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<NearJob>) => void) | null;
  postMessage(reply: NearReply, transfer: Transferable[]): void;
};

scope.onmessage = ({ data }) => {
  const near = echoNear(data.echo, data.dims, data.extentKm, data.reach);
  scope.postMessage({ id: data.id, near }, [near.most.buffer]);
};

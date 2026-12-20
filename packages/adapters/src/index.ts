export * from "./types.js";
export * from "./subtitle.js";
export * from "./youtube.js";
export * from "./local-file.js";

import type { MediaAdapter } from "./types.js";
import { YouTubeAdapter } from "./youtube.js";
import { LocalFileAdapter } from "./local-file.js";

export type RegisteredAdapterId = "youtube" | "local-file";

export function createAdapterForInput(input: string | File): MediaAdapter | null {
  const yt = new YouTubeAdapter();
  if (yt.canHandle(input)) {
    return new YouTubeAdapter(input as string);
  }
  const local = new LocalFileAdapter();
  if (local.canHandle(input)) {
    return new LocalFileAdapter(input as File);
  }
  return null;
}

export function createAdapterById(id: RegisteredAdapterId, mediaId?: string): MediaAdapter {
  switch (id) {
    case "youtube":
      return new YouTubeAdapter(mediaId ?? "");
    case "local-file":
      return new LocalFileAdapter();
  }
}

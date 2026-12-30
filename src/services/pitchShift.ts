import SongNookPitchShiftModule, {
  type NativeMixedRenderRequest,
  type NativeMixedRenderResult,
  type NativePitchShiftCapabilities,
  type NativePitchShiftRenderRequest,
  type NativePitchShiftRenderResult,
} from "../../modules/songnook-pitch-shift";
import {
  buildUnavailablePitchShiftCapabilities,
  clampPitchShiftSemitones,
  type PitchShiftCapabilities,
} from "../domain/pitchShift";
import { cutMixInputHeads } from "./mixInputHeads";

function normalizeCapabilities(
  capabilities: NativePitchShiftCapabilities | null | undefined
): PitchShiftCapabilities {
  if (!capabilities) {
    return buildUnavailablePitchShiftCapabilities();
  }

  return {
    isAvailable: capabilities.isAvailable,
    supportsPracticePlayback: capabilities.supportsPracticePlayback,
    supportsEditorPreview: capabilities.supportsEditorPreview,
    supportsOfflineRender: capabilities.supportsOfflineRender,
    minSemitones: capabilities.minSemitones,
    maxSemitones: capabilities.maxSemitones,
    supportsPlayAlongClick: !!capabilities.supportsPlayAlongClick,
    supportsPlayAlongHaptic: !!capabilities.supportsPlayAlongHaptic,
  };
}

export function isPitchShiftAvailable() {
  return SongNookPitchShiftModule?.isAvailable?.() ?? false;
}

export async function getPitchShiftCapabilities(): Promise<PitchShiftCapabilities> {
  if (!SongNookPitchShiftModule) {
    return buildUnavailablePitchShiftCapabilities();
  }

  try {
    return normalizeCapabilities(await SongNookPitchShiftModule.getCapabilities());
  } catch (error) {
    console.warn("Pitch shift capabilities lookup failed", error);
    return buildUnavailablePitchShiftCapabilities();
  }
}

export async function renderPitchShiftedFile(
  request: Omit<NativePitchShiftRenderRequest, "semitones" | "playbackRate"> & {
    semitones: number;
    playbackRate?: number;
  }
): Promise<NativePitchShiftRenderResult> {
  if (!SongNookPitchShiftModule) {
    throw new Error("Pitch shift module unavailable.");
  }

  const capabilities = await getPitchShiftCapabilities();
  if (!capabilities.isAvailable || !capabilities.supportsOfflineRender) {
    throw new Error("Pitch shift file rendering is not available yet.");
  }

  return SongNookPitchShiftModule.renderPitchShiftedFile({
    ...request,
    semitones: clampPitchShiftSemitones(request.semitones),
    playbackRate: request.playbackRate ?? 1,
  });
}

export async function renderMixedFile(
  request: NativeMixedRenderRequest
): Promise<NativeMixedRenderResult> {
  if (!SongNookPitchShiftModule) {
    throw new Error("Pitch shift module unavailable.");
  }

  const capabilities = await getPitchShiftCapabilities();
  if (!capabilities.isAvailable || !capabilities.supportsOfflineRender) {
    throw new Error("Mixed audio rendering is not available yet.");
  }

  if (!Array.isArray(request.inputs) || request.inputs.length === 0) {
    throw new Error("Mixed audio rendering requires at least one input.");
  }

  const { inputs, release } = await cutMixInputHeads(request.inputs);
  try {
    return await SongNookPitchShiftModule.renderMixedFile({ ...request, inputs });
  } finally {
    release();
  }
}

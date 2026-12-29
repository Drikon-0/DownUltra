/**
 * DownUltra — غلاف IPC لنطاق أوامر `download_engine_*` (المرحلة 2)
 * ⚠️ موديول معياري: لا يستورد من أي عرض (views).
 * أحداث التقدّم: listen("download_engine://progress") و "://done".
 */
import { invoke } from "@tauri-apps/api/core";

export type EngineTarget = "ytdlp" | "ffmpeg";
export type ResolveMode = "manual" | "auto" | "system" | "missing";

export interface ToolStatus {
  mode: ResolveMode;
  path: string | null;
  installed: boolean;
  version: string | null;
  source: string | null;
}

export interface EngineStatus {
  ytdlp: ToolStatus;
  ffmpeg: ToolStatus;
}

export interface InstallResult {
  path: string;
  version: string | null;
}

export interface ProgressEvent {
  target: EngineTarget;
  received: number;
  total: number | null;
}

export interface DoneEvent {
  target: EngineTarget;
  ok: boolean;
  path?: string;
  message?: string;
}

export function engineStatus(): Promise<EngineStatus> {
  return invoke<EngineStatus>("download_engine_status");
}

export function engineResolve(target: EngineTarget): Promise<ToolStatus> {
  return invoke<ToolStatus>("download_engine_resolve", { target });
}

export function engineCheck(target: EngineTarget): Promise<ToolStatus> {
  return invoke<ToolStatus>("download_engine_check", { target });
}

/** تنزيل غير محجوب — تابع التقدّم عبر حدث `download_engine://progress`. */
export function engineInstall(target: EngineTarget): Promise<InstallResult> {
  return invoke<InstallResult>("download_engine_install", { target });
}

export function engineCancel(): Promise<boolean> {
  return invoke<boolean>("download_engine_cancel");
}

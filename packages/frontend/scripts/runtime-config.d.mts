// Declarations for runtime-config.mjs, the copy of ttl-editor's shared
// generator. Only what vite.config.ts and the tests use.
import type { Plugin } from 'vite';

export interface Setting {
  readonly key: string;
  readonly variable: string;
  readonly type: 'url' | 'name';
  readonly default?: string;
}

export interface Descriptor {
  readonly global: string;
  readonly settings: readonly Setting[];
}

export class RuntimeConfigError extends Error {
  problems: string[];
  constructor(problems: string[]);
}

export class DescriptorError extends Error {
  problems: string[];
  constructor(problems: string[]);
}

export function validateDescriptor(raw: unknown, source?: string): Descriptor;
export function loadDescriptor(path: string): Descriptor;
export function configFromEnv(
  env: Record<string, string | undefined>,
  descriptor: Descriptor,
  options?: { prefix?: string }
): Record<string, string>;
export function renderConfig(config: Record<string, string>, descriptor: Descriptor): string;
export function readConfigFile(path: string, descriptor: Descriptor): Record<string, string> | null;
export function checkDist(
  distDir: string,
  descriptor: Descriptor,
  options?: { expect?: Record<string, string>; forbidden?: string[] }
): string[];
export function runtimeConfigPlugin(options: { descriptor: Descriptor }): Plugin;
export function parseArgs(argv: string[]): {
  expect: string[];
  [flag: string]: string | string[] | undefined;
};
export function parseExpect(pairs: string[]): Record<string, string>;

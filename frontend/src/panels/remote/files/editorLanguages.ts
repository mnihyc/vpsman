import { StreamLanguage, type StreamParser } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { pathName } from "./paths";

/**
 * Highlighting for the files people edit on servers. Each language is loaded
 * when the first file of its kind is opened.
 */
type Loader = () => Promise<Extension>;

const stream = async <T>(
  load: Promise<Record<string, unknown>>,
  name: string,
): Promise<Extension> =>
  StreamLanguage.define((await load)[name] as StreamParser<T>);

const css: Loader = async () =>
  (await import("@codemirror/lang-css")).css();
const html: Loader = async () =>
  (await import("@codemirror/lang-html")).html();
const markdown: Loader = async () =>
  (await import("@codemirror/lang-markdown")).markdown();
const script = (typescript: boolean, jsx: boolean): Loader => async () =>
  (await import("@codemirror/lang-javascript")).javascript({ jsx, typescript });
const shell: Loader = () =>
  stream(import("@codemirror/legacy-modes/mode/shell"), "shell");
const settings: Loader = () =>
  stream(import("@codemirror/legacy-modes/mode/properties"), "properties");
const yaml: Loader = () =>
  stream(import("@codemirror/legacy-modes/mode/yaml"), "yaml");
const nginx: Loader = async () => {
  const modes: Record<string, unknown> = await import(
    "@codemirror/legacy-modes/mode/nginx"
  );
  const mode = modes.nginx as StreamParser<unknown>;
  return StreamLanguage.define({
    ...mode,
    // "sites-enabled/*" is a pattern here, not the start of a comment.
    token: (text, state) =>
      text.match("/*") ? null : mode.token(text, state),
  });
};

const BY_ENDING: Record<string, Loader> = {
  bash: shell,
  cfg: settings,
  cjs: script(false, false),
  conf: settings,
  css,
  diff: () => stream(import("@codemirror/legacy-modes/mode/diff"), "diff"),
  env: settings,
  go: () => stream(import("@codemirror/legacy-modes/mode/go"), "go"),
  htm: html,
  html,
  ini: settings,
  js: script(false, false),
  json: () => stream(import("@codemirror/legacy-modes/mode/javascript"), "json"),
  jsx: script(false, true),
  lua: () => stream(import("@codemirror/legacy-modes/mode/lua"), "lua"),
  markdown,
  md: markdown,
  mjs: script(false, false),
  mount: settings,
  patch: () => stream(import("@codemirror/legacy-modes/mode/diff"), "diff"),
  pl: () => stream(import("@codemirror/legacy-modes/mode/perl"), "perl"),
  properties: settings,
  py: () => stream(import("@codemirror/legacy-modes/mode/python"), "python"),
  rb: () => stream(import("@codemirror/legacy-modes/mode/ruby"), "ruby"),
  rs: () => stream(import("@codemirror/legacy-modes/mode/rust"), "rust"),
  service: settings,
  sh: shell,
  socket: settings,
  sql: () =>
    stream(import("@codemirror/legacy-modes/mode/sql"), "standardSQL"),
  target: settings,
  timer: settings,
  toml: () => stream(import("@codemirror/legacy-modes/mode/toml"), "toml"),
  ts: script(true, false),
  tsx: script(true, true),
  xml: () => stream(import("@codemirror/legacy-modes/mode/xml"), "xml"),
  yaml,
  yml: yaml,
  zsh: shell,
};

const BY_NAME: Record<string, Loader> = {
  ".bash_aliases": shell,
  ".bash_profile": shell,
  ".bashrc": shell,
  ".env": settings,
  ".profile": shell,
  ".zshrc": shell,
  dockerfile: () =>
    stream(import("@codemirror/legacy-modes/mode/dockerfile"), "dockerFile"),
  profile: shell,
};

/** Null for files that are shown as plain text. */
export function languageFor(path: string): Loader | null {
  const name = pathName(path).toLocaleLowerCase();
  // Its files are called conf like all others, but look nothing like them.
  if (/(^|\/)nginx(\/|\.conf$)/.test(path) && !/\.(html?|md)$/.test(name)) {
    return nginx;
  }
  const ending = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  return BY_NAME[name] ?? BY_ENDING[ending] ?? null;
}

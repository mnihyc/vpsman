import { ArrowUp, Copy, Pencil, Pin, PinOff, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton, TextInput } from "../../../ui/controls";
import { breadcrumbs, normalizePath, parentPath, pathProblem } from "./paths";

/** Where one is: every folder on the way is a click, and it can be typed. */
export function FolderBar({
  children,
  loading,
  onCopy,
  onOpen,
  onPin,
  onRefresh,
  path,
  pinned,
  summary,
}: {
  children?: ReactNode;
  loading: boolean;
  onCopy: () => void;
  onOpen: (path: string) => void;
  onPin: () => void;
  onRefresh: () => void;
  path: string;
  pinned: boolean;
  /** What is in the folder: "5 folders, 12 files, 3.4 MB". */
  summary: string | null;
}) {
  const [typing, setTyping] = useState(false);
  return (
    <div className="remPathBar">
      <IconButton
        disabled={path === "/"}
        icon={ArrowUp}
        label="Up one folder"
        onClick={() => onOpen(parentPath(path))}
      />
      {typing ? (
        <PathField
          onClose={() => setTyping(false)}
          onOpen={onOpen}
          path={path}
        />
      ) : (
        <div className="remPathBox">
          <nav aria-label="Folder" className="remCrumbs">
            <ol>
              {breadcrumbs(path).map((step) => (
                <li key={step.path}>
                  <Button
                    aria-current={step.path === path ? "location" : undefined}
                    onClick={() => onOpen(step.path)}
                    size="sm"
                    variant="quiet"
                  >
                    {step.label}
                  </Button>
                </li>
              ))}
            </ol>
          </nav>
          {/* The free space takes a typed path, as in every file manager. */}
          <span className="remPathFree" onClick={() => setTyping(true)} />
          <IconButton
            icon={Pencil}
            label="Type a path"
            onClick={() => setTyping(true)}
            size="sm"
          />
          <IconButton
            icon={Copy}
            label="Copy the path of this folder"
            onClick={onCopy}
            size="sm"
          />
        </div>
      )}
      <IconButton
        icon={pinned ? PinOff : Pin}
        label={pinned ? "Unpin this folder" : "Pin this folder"}
        onClick={onPin}
        pressed={pinned}
      />
      {summary && <span className="remPathFacts num">{summary}</span>}
      {children}
      <IconButton
        busy={loading}
        icon={RefreshCw}
        label={loading ? "Reading the folder" : "Refresh"}
        onClick={onRefresh}
      />
    </div>
  );
}

function PathField({
  onClose,
  onOpen,
  path,
}: {
  onClose: () => void;
  onOpen: (path: string) => void;
  path: string;
}) {
  const [text, setText] = useState(path);
  const [tried, setTried] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const problem = tried ? pathProblem(text) : null;
  useEffect(() => field.current?.select(), []);
  return (
    <form
      className="remPathField"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (pathProblem(text)) return;
        onOpen(normalizePath(text));
        onClose();
      }}
    >
      <TextInput
        aria-invalid={problem ? true : undefined}
        aria-label="Path"
        autoComplete="off"
        autoFocus
        code
        onBlur={() => {
          if (!tried) onClose();
        }}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        ref={field}
        value={text}
      />
      {problem && (
        <span className="fieldError" role="alert">
          {problem}
        </span>
      )}
    </form>
  );
}

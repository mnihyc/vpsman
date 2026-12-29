import { useEffect, useRef, useState, type PointerEvent } from "react";
import { canonicalColor } from "../../monitoring/pingArrangement";
import {
  followColor,
  hexToHsv,
  hsvToHex,
  wheelPoint,
  type Hsv,
} from "../../monitoring/hsv";
import { DEFAULT_PING_COLORS } from "../../pingTargetDisplay";
import { Button, Field, Popover, TextInput } from "../../ui/controls";

/** A color, chosen from eight that work well together or freely. */
export function ColorPicker({
  color,
  defaultColor,
  disabled,
  name,
  onChange,
}: {
  /** #RRGGBB. */
  color: string;
  defaultColor: string;
  disabled: boolean;
  /** Whose color it is. */
  name: string;
  onChange: (color: string) => void;
}) {
  return (
    <Popover
      align="end"
      className="monColor"
      label={`Color of ${name}`}
      trigger={
        <button
          aria-label={`Change the color of ${name}, now ${color}`}
          className="monColorOpen"
          disabled={disabled}
          type="button"
        >
          <i style={{ background: color }} />
        </button>
      }
    >
      <div aria-label="Suggested colors" className="monColorSet" role="group">
        {DEFAULT_PING_COLORS.map((suggested) => (
          <button
            aria-label={suggested.toUpperCase()}
            aria-pressed={suggested.toUpperCase() === color}
            key={suggested}
            onClick={() => onChange(suggested.toUpperCase())}
            type="button"
          >
            <i style={{ background: suggested }} />
          </button>
        ))}
      </div>
      <ColorWheel color={color} onChange={onChange} />
      <HexField color={color} onChange={onChange} />
      <Button
        disabled={color === defaultColor}
        onClick={() => onChange(defaultColor)}
        size="sm"
      >
        Use the default color
      </Button>
    </Popover>
  );
}

/** Takes effect with every complete color, and says when it is not one. */
function HexField({
  color,
  onChange,
}: {
  color: string;
  onChange: (color: string) => void;
}) {
  const [text, setText] = useState(color);
  const typed = canonicalColor(text);
  useEffect(() => {
    setText((current) => (canonicalColor(current) === color ? current : color));
  }, [color]);
  return (
    <Field error={typed ? undefined : "Use #RGB or #RRGGBB."} label="Hex color">
      <TextInput
        code
        maxLength={7}
        onBlur={() => setText(color)}
        onChange={(event) => {
          setText(event.target.value);
          const next = canonicalColor(event.target.value);
          if (next) onChange(next);
        }}
        spellCheck={false}
        value={text}
      />
    </Field>
  );
}

function ColorWheel({
  color,
  onChange,
}: {
  color: string;
  onChange: (color: string) => void;
}) {
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const hueRef = useRef<HTMLInputElement>(null);
  useEffect(() => setHsv((current) => followColor(current, color)), [color]);

  function change(next: Hsv) {
    setHsv(next);
    onChange(hsvToHex(next));
  }

  function follow(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    change(
      wheelPoint(
        hsv,
        (event.clientX - box.left - box.width / 2) / (box.width / 2),
        (event.clientY - box.top - box.height / 2) / (box.height / 2),
      ),
    );
  }

  const angle = (hsv.h * Math.PI) / 180;
  return (
    <>
      <div
        aria-label="Color wheel"
        className="monWheel"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault();
          hueRef.current?.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          follow(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            follow(event);
          }
        }}
        role="group"
      >
        <span
          aria-hidden
          className="monWheelShade"
          style={{ opacity: 1 - hsv.v }}
        />
        <span
          aria-hidden
          className="monWheelThumb"
          style={{
            backgroundColor: hsvToHex(hsv),
            left: `${50 + Math.cos(angle) * hsv.s * 50}%`,
            top: `${50 + Math.sin(angle) * hsv.s * 50}%`,
          }}
        />
        <label className="srOnly">
          Hue
          <input
            aria-valuetext={`${Math.round(hsv.h)} degrees`}
            max={360}
            min={0}
            onChange={(event) =>
              change({ ...hsv, h: event.currentTarget.valueAsNumber })
            }
            ref={hueRef}
            step={1}
            type="range"
            value={hsv.h}
          />
        </label>
        <label className="srOnly">
          Saturation
          <input
            aria-valuetext={`${Math.round(hsv.s * 100)} percent`}
            max={100}
            min={0}
            onChange={(event) =>
              change({ ...hsv, s: event.currentTarget.valueAsNumber / 100 })
            }
            step={1}
            type="range"
            value={hsv.s * 100}
          />
        </label>
      </div>
      <label className="monBrightness">
        Brightness
        <input
          aria-valuetext={`${Math.round(hsv.v * 100)} percent`}
          max={255}
          min={0}
          onChange={(event) =>
            change({ ...hsv, v: event.currentTarget.valueAsNumber / 255 })
          }
          step={1}
          style={{
            background: `linear-gradient(to right, #000, ${hsvToHex({ ...hsv, v: 1 })})`,
          }}
          type="range"
          value={hsv.v * 255}
        />
      </label>
    </>
  );
}

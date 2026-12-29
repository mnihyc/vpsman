import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useId, useState } from "react";
import { FRONTEND_BUILD_NUMBER, RELEASE_TAG } from "../../buildInfo";
import { useConfirm } from "../../console/confirm";
import { RouteLink, useServers } from "../../console/navigation";
import {
  pageById,
  sectionForPage,
  SECTIONS,
  type ConsolePage,
} from "../../console/routes";
import { SERVER_PIN } from "../../console/Sidebar";
import { useConsole } from "../../console/ConsoleContext";
import {
  setAppearance,
  useAppearance,
  type Accent,
  type Density,
  type ThemeChoice,
} from "../../ui/appearance";
import {
  Button,
  IconButton,
  Segmented,
  Select,
  Switch,
  type Option,
} from "../../ui/controls";
import { Notice } from "../../ui/display";
import { ListRow, Section } from "../../ui/page";
import {
  BROWSER_DATA_GROUPS,
  clearBrowserData,
  countBrowserData,
  type BrowserDataGroup,
} from "./browserData";
import { PreferenceRow } from "./PreferenceRow";
import {
  browserTimeZone,
  clockIn,
  timeZoneGroups,
  timeZoneName,
} from "./timeZones";
import { usePreferenceChange } from "./usePreferenceChange";

/** How the console looks and reads for one person. Every choice acts at once. */
export function PreferencesPage() {
  return (
    <>
      <AppearanceSection />
      <DisplaySection />
      <BrowserSection />
    </>
  );
}

/* This browser --------------------------------------------------------------------- */

const THEMES: ReadonlyArray<{ label: string; value: ThemeChoice }> = [
  { label: "Like the system", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];
const DENSITIES: ReadonlyArray<{ label: string; value: Density }> = [
  { label: "Comfortable", value: "comfortable" },
  { label: "Compact", value: "compact" },
];
const ACCENTS: ReadonlyArray<Option<Accent>> = [
  { icon: swatch("cobalt"), label: "Cobalt", value: "cobalt" },
  { icon: swatch("teal"), label: "Teal", value: "teal" },
  { icon: swatch("violet"), label: "Violet", value: "violet" },
  { icon: swatch("graphite"), label: "Graphite", value: "graphite" },
];

function swatch(accent: Accent) {
  return () => <span aria-hidden className="setSwatch" data-accent={accent} />;
}

function AppearanceSection() {
  const { permissions } = useConsole();
  const appearance = useAppearance();
  const startPageId = useId();
  return (
    <Section description="Only in this browser." title="Appearance">
      <div className="cfgRows">
        <PreferenceRow label="Theme">
          <Segmented
            label="Theme"
            onChange={(theme) => setAppearance({ theme })}
            options={THEMES}
            value={appearance.theme}
          />
        </PreferenceRow>
        <PreferenceRow
          help="Compact fits more rows on the screen. Touch screens always use comfortable sizes."
          label="Density"
        >
          <Segmented
            label="Density"
            onChange={(density) => setAppearance({ density })}
            options={DENSITIES}
            value={appearance.density}
          />
        </PreferenceRow>
        <PreferenceRow label="Accent color">
          <Segmented
            label="Accent color"
            onChange={(accent) => setAppearance({ accent })}
            options={ACCENTS}
            value={appearance.accent}
          />
        </PreferenceRow>
        <PreferenceRow label="Sidebar">
          <Segmented
            label="Sidebar"
            onChange={(sidebar) => setAppearance({ sidebar })}
            options={[
              { label: "Icons and names", value: "full" },
              { label: "Icons only", value: "rail" },
            ]}
            value={appearance.sidebar}
          />
        </PreferenceRow>
        <PreferenceRow
          htmlFor={startPageId}
          label="Start page"
          note="Opens when the address names no page"
        >
          <Select
            id={startPageId}
            onChange={(event) => setAppearance({ startPage: event.target.value })}
            value={
              pageById(appearance.startPage) ? appearance.startPage : "home"
            }
          >
            {SECTIONS.map((section) => {
              const pages = section.pages.filter(
                (page) =>
                  !page.linkOnly && (!page.adminOnly || permissions.admin),
              );
              return pages.length === 1 ? (
                <option key={section.id} value={pages[0].id}>
                  {section.label}
                </option>
              ) : (
                <optgroup key={section.id} label={section.label}>
                  {pages.map((page) => (
                    <option key={page.id} value={page.id}>
                      {page.label}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </Select>
        </PreferenceRow>
        <PinnedPages />
        <PreferenceRow label="Home">
          <span className="cfgRowText muted">
            <span>
              Its parts are chosen on <RouteLink view="Home">Home</RouteLink>,
              with Customize Home.
            </span>
          </span>
        </PreferenceRow>
      </div>
    </Section>
  );
}

function PinnedPages() {
  const { pinned } = useAppearance();
  const { name } = useServers();

  function move(index: number, step: -1 | 1) {
    const next = [...pinned];
    const [pin] = next.splice(index, 1);
    next.splice(index + step, 0, pin);
    setAppearance({ pinned: next });
  }

  return (
    <PreferenceRow
      group
      label="Pinned pages"
      note={pinned.length > 0 ? "First in the sidebar" : undefined}
    >
      {pinned.length === 0 ? (
        <span className="cfgRowText muted">
          None. Use the pin beside the title of a page or server.
        </span>
      ) : (
        <ol className="setPins">
          {pinned.map((pin, index) => {
            const label = pin.startsWith(SERVER_PIN)
              ? name(pin.slice(SERVER_PIN.length))
              : pageName(pageById(pin));
            return (
              <li key={pin}>
                <span>{label}</span>
                <IconButton
                  disabled={index === 0}
                  icon={ArrowUp}
                  label={`Move ${label} up`}
                  onClick={() => move(index, -1)}
                  size="sm"
                />
                <IconButton
                  disabled={index === pinned.length - 1}
                  icon={ArrowDown}
                  label={`Move ${label} down`}
                  onClick={() => move(index, 1)}
                  size="sm"
                />
                <IconButton
                  icon={X}
                  label={`Remove ${label} from the sidebar`}
                  onClick={() =>
                    setAppearance({
                      pinned: pinned.filter((entry) => entry !== pin),
                    })
                  }
                  size="sm"
                />
              </li>
            );
          })}
        </ol>
      )}
    </PreferenceRow>
  );
}

function pageName(page: ConsolePage | null): string {
  if (!page) return "A page that no longer exists";
  const section = sectionForPage(page);
  return page.label === section.label
    ? page.label
    : `${section.label}: ${page.label}`;
}

/* The account ------------------------------------------------------------------------ */

function DisplaySection() {
  const { change, discard, error, retry, state, values } =
    usePreferenceChange();
  const here = browserTimeZone();
  const zone = values.timezone;
  const clock = clockIn(zone ?? here, new Date());
  const zoneId = useId();
  return (
    <Section
      actions={
        <span aria-live="polite" className="muted setSaved">
          {state === "saving" ? "Saving" : state === "saved" ? "Saved" : ""}
        </span>
      }
      description="Saved for your account, wherever you sign in."
      title="Times, sizes and names"
    >
      {error && (
        <Notice
          action={
            <>
              <Button onClick={discard} size="sm">
                Discard
              </Button>
              <Button onClick={retry} size="sm">
                Try again
              </Button>
            </>
          }
          title="Your choice has not been saved"
          tone="bad"
        >
          {error}
        </Notice>
      )}
      <div className="cfgRows">
        <PreferenceRow
          htmlFor={zoneId}
          label="Time zone"
          note={
            clock
              ? `It is ${clock} there now`
              : "This browser does not know the zone and shows its own time"
          }
        >
          <Select
            id={zoneId}
            onChange={(event) => change({ timezone: event.target.value || null })}
            value={zone ?? ""}
          >
            <option value="">
              Like this browser ({timeZoneName(here)})
            </option>
            {timeZoneGroups(zone).map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.zones.map((entry) => (
                  <option key={entry} value={entry}>
                    {timeZoneName(entry)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </PreferenceRow>
        <PreferenceRow
          help="Only how sizes are shown. A quota you enter keeps the unit you gave it."
          label="Data sizes"
          note={
            values.byte_unit_display_mode === "binary"
              ? "1 KiB is 1024 bytes"
              : "1 KB is 1000 bytes"
          }
        >
          <Segmented
            label="Data sizes"
            onChange={(byte_unit_display_mode) =>
              change({ byte_unit_display_mode })
            }
            options={[
              { label: "KB, MB, GB", value: "decimal" },
              { label: "KiB, MiB, GiB", value: "binary" },
            ]}
            value={values.byte_unit_display_mode}
          />
        </PreferenceRow>
        <PreferenceRow
          help="The end of the id tells servers with the same name apart."
          label="Server names"
          note={
            values.vps_name_display_mode === "name"
              ? "For example edge-01"
              : "For example edge-01 (4f2a)"
          }
        >
          <Segmented
            label="Server names"
            onChange={(vps_name_display_mode) =>
              change({ vps_name_display_mode })
            }
            options={[
              { label: "Name and short id", value: "name_id_suffix" },
              { label: "Name only", value: "name" },
            ]}
            value={values.vps_name_display_mode}
          />
        </PreferenceRow>
        <PreferenceRow group label="Location in the server list">
          <Switch
            checked={values.show_country_flags}
            label="Flag"
            onChange={(show_country_flags) => change({ show_country_flags })}
          />
          <Switch
            checked={values.fleet_location_display_mode === "country_region"}
            label="Region beside the country"
            onChange={(shown) =>
              change({
                fleet_location_display_mode: shown
                  ? "country_region"
                  : "country_only",
              })
            }
          />
        </PreferenceRow>
        <PreferenceRow
          help="When a command ran on many servers, equal output is shown once. You can switch for a single job, too."
          label="Compare output of servers"
          note={
            values.bulk_output_compare_mode === "text"
              ? "Line endings and spaces at the end of a line do not count"
              : "Every byte counts"
          }
        >
          <Segmented
            label="Compare output of servers"
            onChange={(bulk_output_compare_mode) =>
              change({ bulk_output_compare_mode })
            }
            options={[
              { label: "Exactly", value: "binary" },
              { label: "As text", value: "text" },
            ]}
            value={values.bulk_output_compare_mode}
          />
        </PreferenceRow>
      </div>
      <p className="muted setElsewhere">
        Which tags the server list shows is set in{" "}
        <RouteLink subpage="groups" view="Fleet">
          Tags
        </RouteLink>
        , which servers a chart shows in{" "}
        <RouteLink subpage="fleet_metrics" view="Observability">
          Monitoring
        </RouteLink>
        .
      </p>
    </Section>
  );
}

/* What this browser remembers ---------------------------------------------------------- */

function BrowserSection() {
  const confirm = useConfirm();
  const [counts] = useState(countBrowserData);

  function reset(group: BrowserDataGroup, label: string, detail: string) {
    void confirm({
      confirmLabel: "Reset and reload",
      detail: `${detail}. The console is loaded again; you stay signed in.`,
      run: () => {
        clearBrowserData([group]);
        window.location.reload();
        // The dialog stays until the page is gone.
        return new Promise(() => undefined);
      },
      title: `Reset ${label.toLowerCase()} in this browser?`,
      tone: group === "views" ? "danger" : "normal",
    });
  }

  return (
    <Section
      description="Nothing here is stored on the control plane."
      title="Remembered by this browser"
    >
      <div className="listRows setReset">
        {BROWSER_DATA_GROUPS.map((group) => (
          <ListRow
            detail={group.detail}
            key={group.id}
            title={group.label}
            trailing={
              <Button
                aria-label={`Reset ${group.label.toLowerCase()}`}
                disabledReason={
                  counts[group.id] === 0 ? "Nothing is stored yet" : null
                }
                onClick={() =>
                  reset(group.id, group.label, group.detail.replace(/\.$/, ""))
                }
                size="sm"
              >
                Reset
              </Button>
            }
          />
        ))}
      </div>
      <p className="muted setElsewhere">
        {["Console", RELEASE_TAG].filter(Boolean).join(" ")}, build{" "}
        {FRONTEND_BUILD_NUMBER}
      </p>
    </Section>
  );
}

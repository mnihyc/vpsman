import { expect, type Locator, type Page } from "@playwright/test";

/**
 * What every page has to get right, whatever it shows. Returns one line for
 * each problem in the topmost dialog, or in the page when none is open.
 */
export async function pageProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const root =
      [...document.querySelectorAll("[role=dialog]")].filter(onScreen).pop() ??
      document.body;

    function onScreen(element: Element): boolean {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.bottom > 0 &&
        box.right > 0 &&
        box.top < window.innerHeight &&
        box.left < window.innerWidth &&
        style.visibility !== "hidden" &&
        Number(style.opacity) > 0.05
      );
    }
    function describe(element: Element): string {
      const text = (
        element.getAttribute("aria-label") ||
        element.textContent ||
        element.getAttribute("placeholder") ||
        ""
      )
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 60);
      return `<${element.tagName.toLowerCase()}> "${text}"`;
    }
    function report(kind: string, found: string[]) {
      const unique = [...new Set(found)];
      if (unique.length > 0) {
        problems.push(`${kind}: ${unique.slice(0, 6).join("; ")}`);
      }
    }

    /* Structure ----------------------------------------------------------- */
    const failure = document.querySelector(".pageError");
    if (failure) problems.push(`page failed: ${describe(failure)}`);
    const headings = [...document.querySelectorAll("h1")].filter(onScreen);
    if (root === document.body && headings.length !== 1) {
      problems.push(`${headings.length} page titles instead of one`);
    }
    const seen = new Set<string>();
    report(
      "ids used twice",
      [...document.querySelectorAll("[id]")].flatMap(({ id }) => {
        if (seen.has(id)) return [id];
        seen.add(id);
        return [];
      }),
    );
    const text = (root as HTMLElement).innerText;
    const leak = /.{0,30}(\bundefined\b|\bNaN\b|\[object Object\]).{0,20}/.exec(
      text,
    );
    if (leak) problems.push(`raw value on screen: ${leak[0]}`);

    /* Layout -------------------------------------------------------------- */
    const overflow =
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth;
    if (overflow > 1) problems.push(`page scrolls sideways by ${overflow} px`);
    report(
      "content wider than its area",
      [
        ...root.querySelectorAll(
          ".main, .pageBody, .overlayBody, .section, .toolbar, .pageHeadTop",
        ),
      ]
        .filter(
          (area) =>
            onScreen(area) &&
            area.scrollWidth > area.clientWidth + 1 &&
            !["auto", "scroll"].includes(getComputedStyle(area).overflowX),
        )
        .map(describe),
    );

    /* Controls ------------------------------------------------------------ */
    const controls = [
      ...root.querySelectorAll<HTMLElement>(
        "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=switch], [role=tab]",
      ),
    ].filter(
      (control) => onScreen(control) && !control.closest("[aria-hidden=true]"),
    );
    report(
      "controls without a name",
      controls
        .filter(
          (control) =>
            !control.getAttribute("aria-label") &&
            !control.getAttribute("aria-labelledby") &&
            !control.textContent?.trim() &&
            !(control as HTMLInputElement).labels?.length &&
            !control.title,
        )
        .map((control) => control.outerHTML.slice(0, 90)),
    );
    report(
      "targets under 24 px",
      controls
        .filter((control) => {
          // Links in running text and boxes inside a larger label are exempt.
          if (getComputedStyle(control).display === "inline") return false;
          if (
            control.matches("input[type=checkbox], input[type=radio]") &&
            control.closest("label, .gridCell, .gridHeaderCell")
          ) {
            return false;
          }
          const { height, width } = control.getBoundingClientRect();
          return height < 23.5 || width < 23.5;
        })
        .map(describe),
    );
    report(
      "main action switched off without a reason",
      controls
        .filter((control) =>
          control.matches(".btn[data-variant=primary]:disabled"),
        )
        .map(describe),
    );

    /* Text ---------------------------------------------------------------- */
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const pen = canvas.getContext("2d", { willReadFrequently: true })!;
    const parsed = new Map<string, number[]>();
    // Drawing a pixel understands every color syntax CSS has.
    function color(css: string): number[] {
      let value = parsed.get(css);
      if (!value) {
        pen.clearRect(0, 0, 1, 1);
        pen.fillStyle = css;
        pen.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = pen.getImageData(0, 0, 1, 1).data;
        value = [red, green, blue, alpha / 255];
        parsed.set(css, value);
      }
      return value;
    }
    function over(top: number[], bottom: number[]): number[] {
      return bottom.map(
        (value, index) => top[index] * top[3] + value * (1 - top[3]),
      );
    }
    function behind(element: Element): number[] {
      const layers: number[][] = [];
      let node: Element | null = element;
      while (node) {
        const layer = color(getComputedStyle(node).backgroundColor);
        if (layer[3] > 0) layers.push(layer);
        if (layer[3] > 0.99) break;
        node = node.parentElement;
      }
      return layers.reduceRight(
        (bottom, layer) => over(layer, bottom),
        [255, 255, 255],
      );
    }
    function luminance(rgb: number[]): number {
      const [red, green, blue] = rgb.map((value) => {
        const share = value / 255;
        return share <= 0.03928
          ? share / 12.92
          : ((share + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    }
    const faint: string[] = [];
    const tiny: string[] = [];
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      const element = node.parentElement;
      if (
        !element ||
        !node.textContent?.trim() ||
        element.closest(
          "svg, .xterm, .srOnly, :disabled, [aria-disabled=true], [aria-hidden=true], option",
        ) ||
        !onScreen(element)
      ) {
        continue;
      }
      const style = getComputedStyle(element);
      const size = Number.parseFloat(style.fontSize);
      if (size < 11) tiny.push(`${describe(element)} ${size}px`);
      const background = behind(element);
      const levels = [
        luminance(over(color(style.color), background)),
        luminance(background),
      ].sort((left, right) => right - left);
      const ratio = (levels[0] + 0.05) / (levels[1] + 0.05);
      const large =
        size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.02) {
        faint.push(`${describe(element)} ${ratio.toFixed(2)}:1`);
      }
    }
    report("text too faint", faint);
    report("text too small", tiny);
    return problems;
  });
}

/**
 * Waits until these dialogs are closed. Name the one on top first: a form
 * behind an open question counts as hidden already.
 */
export async function expectClosed(...dialogs: Locator[]) {
  for (const dialog of dialogs) await expect(dialog).toHaveCount(0);
}

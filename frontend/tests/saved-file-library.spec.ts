import { test, expect } from "@playwright/test";
import { openAt } from "./support/runHelpers";
import { fileTransferSourceArtifacts } from "./support/jobSessionFixtures";
import { pageProblems } from "./support/pageChecks";
import { openRareTransferTool } from "./support/remoteTools";

const [original] = fileTransferSourceArtifacts;
const version = (index: number) => {
  const id = "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
  return {
    ...original,
    id,
    created_at: new Date(
      Date.parse(original.created_at) + index * 1000,
    ).toISOString(),
    sha256_hex: index.toString(16).padStart(64, "a"),
    download_path: "/api/v1/file-transfer-sources/" + id + "/artifact",
  };
};

test("a saved version stays selectable from both lists after 1,000 later uploads with the same name", async ({
  isMobile,
  page,
}) => {
  const sources = [
    ...Array.from({ length: 1000 }, (_, i) => version(i + 1)),
    original,
  ];
  await openAt(page, "#/remote/transfers", {
    fileTransferSourceArtifactsOverride: sources,
  });
  await openRareTransferTool(page, isMobile, "Saved files");
  const saved = page.getByRole("dialog", { name: "Saved files" });
  await expect(saved.getByRole("listitem")).toHaveCount(25);
  await saved.getByLabel("Search saved files").fill(original.id);
  await expect(saved.getByRole("listitem")).toHaveCount(1);
  await expect(saved.getByRole("listitem")).toContainText(
    original.sha256_hex.slice(0, 12),
  );
  expect(await pageProblems(page)).toEqual([]);
  await saved.getByRole("button", { name: "Close", exact: true }).click();

  // Without room beside the list the form is a sheet.
  if (isMobile) {
    await page.getByRole("button", { name: "Upload", exact: true }).click();
  }
  const upload = isMobile
    ? page.getByRole("dialog", { name: "Upload files" })
    : page.getByRole("region", { name: "New transfer" });
  await upload.getByRole("button", { name: "Use a saved file" }).click();
  const chooser = page.getByRole("dialog", { name: "Choose a saved file" });
  await chooser
    .getByLabel("Search saved files")
    .fill(original.sha256_hex.toUpperCase());
  await expect(chooser.getByRole("listitem")).toHaveCount(1);
  expect(await pageProblems(page)).toEqual([]);
  await chooser.getByRole("button", { name: "Use file", exact: true }).click();
  await expect(chooser).toHaveCount(0);
  await expect(upload.getByRole("listitem")).toContainText(original.name);
  expect(await pageProblems(page)).toEqual([]);
});

test("wrong saved bytes of the same size do not reach the upload form", async ({
  isMobile,
  page,
}) => {
  const advertised = { ...original, sha256_hex: "e".repeat(64) };
  await openAt(page, "#/remote/transfers", {
    fileTransferSourceArtifactsOverride: [advertised],
  });
  await openRareTransferTool(page, isMobile, "Saved files");
  const saved = page.getByRole("dialog", { name: "Saved files" });
  await saved.getByRole("button", { name: "Upload to a server" }).click();
  await expect(saved).toContainText(
    "The contents differ from the selected version",
  );
  await expect(page.getByRole("dialog", { name: "Upload files" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("list", { name: "Files to upload" })).toHaveCount(
    0,
  );
  expect(await pageProblems(page)).toEqual([]);
});

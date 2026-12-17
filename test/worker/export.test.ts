import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { APP, signIn } from "./helpers";

const send = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

function files(buffer: ArrayBuffer): Record<string, string> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder();
  const entries: Record<string, string> = {};
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength + view.getUint16(offset + 28, true);
    entries[name] = decoder.decode(bytes.subarray(start, start + size));
    offset = start + size;
  }
  return entries;
}

it("exports current Markdown paths, trash, and retained revisions as a private download", async () => {
  const { api } = await signIn();
  const path = "Skills/Roles/Architect/SKILL";
  await api("/api/notes", send("PUT", { path, body: "Earlier" }));
  await api("/api/notes", send("PUT", { path, body: "Latest [[Other]]" }));
  const old = await api("/api/notes", send("PUT", { path: "Old", body: "Trashed" }));
  const { note: { id } } = await old.json() as { note: { id: string } };
  await api("/api/notes/trash", send("POST", { id }));

  const response = await api("/api/export");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toContain("attachment;");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const entries = files(await response.arrayBuffer());
  expect(entries[`notes/${path}.md`]).toBe("Latest [[Other]]");
  expect(entries[`trash/${id}/Old.md`]).toBe("Trashed");
  expect(Object.entries(entries)).toEqual(expect.arrayContaining([
    [expect.stringMatching(/^revisions\/[^/]+\/1\/Skills\/Roles\/Architect\/SKILL\.md$/), "Earlier"],
  ]));
});

it("requires a session and refuses to export another user's workspace", async () => {
  const owner = await signIn();
  const other = await signIn();
  expect((await exports.default.fetch(`${APP}/api/export`)).status).toBe(401);
  expect((await other.api("/api/export", { headers: { "x-workspace": owner.workspaceId } })).status).toBe(403);
});

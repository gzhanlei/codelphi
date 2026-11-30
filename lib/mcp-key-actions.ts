type Fetcher = (input: string, init?: { method: string }) => Promise<Response>;

/** Require an explicit confirmation before an irreversible key revocation. */
export async function revokeMcpKey(id: number, message: string, confirm: (message: string) => boolean, fetcher: Fetcher): Promise<boolean> {
  if (!confirm(message)) return false;
  const response = await fetcher(`/api/mcp-keys/${id}`, { method: "POST" });
  const data = await response.json() as { error?: string };
  if (!response.ok) throw new Error(data.error ?? "撤销失败");
  return true;
}

export async function copyTextToClipboard(text: string, write: (text: string) => Promise<void>): Promise<"copied" | "failed"> {
  try {
    await write(text);
    return "copied";
  } catch {
    return "failed";
  }
}

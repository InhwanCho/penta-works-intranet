// Keep plain text compatible with existing revisions. Tables and graphs are explicit blocks.
export function blocks(text: string) {
  return text
    .split(/(\[(?:표|그래프)\][\s\S]*?\[끝\])/g)
    .filter(Boolean)
    .map((part) => {
      const rows = part
        .split("\n")
        .slice(1, -1)
        .map((r) => r.split("|").map((v) => v.trim()));
      if (
        part.startsWith("[표]") &&
        rows.length &&
        rows[0].length <= 8 &&
        rows.every((r) => r.length === rows[0].length)
      )
        return { kind: "table" as const, rows };
      if (
        part.startsWith("[그래프]") &&
        rows.length &&
        rows.every((r) => r.length === 2 && r[1] && Number.isFinite(+r[1]) && +r[1] >= 0)
      ) {
        const max = Math.max(...rows.map((r) => +r[1])) || 1;
        return { kind: "graph" as const, rows, max };
      }
      return {
        kind: "text" as const,
        runs: part.split(/(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*)/g).map((s) => {
          const bold = /^\*\*.+\*\*$/.test(s),
            under = /^__.+__$/.test(s),
            italics = !bold && /^\*.+\*$/.test(s);
          return { text: bold || under ? s.slice(2, -2) : italics ? s.slice(1, -1) : s, bold, under, italics };
        }),
      };
    });
}

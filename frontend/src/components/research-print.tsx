"use client";
import { useState } from "react";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { Note } from "./research-notes";
import type { Topic } from "./research-data";
import { filesBase } from "./research-data";
import { blocks } from "./research-blocks";

async function imageData(url: string) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw Error();
  const img = await createImageBitmap(await response.blob());
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return canvas.toDataURL("image/jpeg", 0.9);
}
function formatted(value: string): Content[] {
  return blocks(value).map((b): Content => {
    if (b.kind === "table")
      return {
        table: { headerRows: 1, widths: b.rows[0].map(() => "*"), body: b.rows },
        layout: "lightHorizontalLines",
      };
    if (b.kind === "graph")
      return {
        stack: b.rows.map(([label, v]) => ({
          columns: [
            { width: 90, text: label },
            { width: 190, canvas: [{ type: "rect", x: 0, y: 2, w: 180 * (+v / b.max), h: 8, color: "#4576a2" }] },
            { text: v },
          ],
        })),
      };
    return {
      text: b.runs.map((r) => ({
        text: r.text,
        bold: r.bold || r.italics,
        decoration: r.under ? "underline" : undefined,
      })),
    };
  });
}
const blue = "#305a81";
async function definition(records: Note[], topic?: Topic): Promise<TDocumentDefinitions> {
  const first = records[0],
    last = records[records.length - 1];
  const title = topic?.name || first.project;
  const content: Content[] = [
    { text: title, fontSize: 21, bold: true, margin: [0, 0, 0, 14] },
    {
      table: {
        widths: [77, "*"],
        body: [
          ["연구 과제", first.project],
          ["기록 기간", first.researchDate + "  –  " + last.researchDate],
          [
            "참여 연구자",
            Array.from(new Set(records.flatMap((n) => n.researchers.split(",").map((s) => s.trim())))).join(", "),
          ],
          ...(topic?.goal ? [["연구 목표", topic.goal]] : []),
        ],
      },
      layout: "lightHorizontalLines",
    },
  ];
  const docs: string[][] = [];
  for (const [index, n] of records.entries()) {
    content.push({
      stack: [
        {
          text: String(index + 1).padStart(2, "0") + "    " + (n.title || n.project),
          fontSize: 14,
          bold: true,
          color: blue,
          margin: [0, 16, 0, 5],
        },
        {
          text: n.researchDate + "    |    " + n.location + "    |    " + n.researchers,
          fontSize: 10,
          margin: [0, 0, 0, 8],
        },
      ],
      unbreakable: true,
    });
    for (const [label, v] of [
      ["연구 목적", n.purpose],
      ["실험 방법", n.activity],
      ["결과 및 관찰", n.result],
      ["다음 실험", n.nextStep],
    ])
      if (v) {
        content.push({
          columns: [{ text: label!, bold: true, width: 80, color: blue }, { stack: formatted(v) }],
          margin: [0, 4, 0, 5],
        });
      }
    for (const f of n.files) {
      docs.push([String(docs.length + 1), n.researchDate, f.name]);
      if (f.mimeType?.startsWith("image/"))
        content.push({
          stack: [
            {
              image: await imageData(f.previewUrl || filesBase + "/files/" + f.id + "/content"),
              fit: [440, 270],
              alignment: "center",
            },
            { text: f.name, fontSize: 9, alignment: "center" },
          ],
          unbreakable: true,
          margin: [0, 7, 0, 7],
        });
    }
    content.push({
      text:
        "작성  " +
        n.author +
        "  " +
        n.createdAt +
        (n.editedAt ? "     수정  " + n.editedBy + "  " + n.editedAt + "   (" + n.version + "판)" : ""),
      fontSize: 9,
      color: "#52677d",
      margin: [0, 7, 0, 5],
    });
  }
  if (docs.length)
    content.push({
      margin: [0, 16, 0, 0],
      table: {
        widths: [35, 82, "*"],
        headerRows: 2,
        keepWithHeaderRows: 1,
        body: [
          [{ text: "첨부 자료 목록   ·   원본 별도", bold: true, colSpan: 3, margin: [0, 4, 0, 5] }, "", ""],
          ["번호", "실험일", "파일명"],
          ...docs,
        ],
      },
      layout: "lightHorizontalLines",
    });
  return {
    info: { title: "연구노트 " + title },
    pageSize: "A4",
    pageMargins: [50, 65, 50, 60],
    defaultStyle: { font: "Nanum", color: "#22384e", fontSize: 10.5, lineHeight: 1.4 },
    header: { text: "PENTA WORKS     |     연구노트", margin: [50, 25, 50, 0], bold: true, color: blue },
    footer: (page, count) => ({
      text: "펜타웍스     /     " + page + "  ·  " + count,
      alignment: "right",
      margin: [50, 16, 50, 0],
      fontSize: 9,
    }),
    content,
  };
}
export function ResearchPrint({
  notes,
  topic,
  preview = false,
}: {
  notes: Note[];
  topic?: Topic;
  preview?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const records = notes
    .filter((n) => !n.sample)
    .sort((a, b) => a.researchDate.localeCompare(b.researchDate) || a.id - b.id);
  if (!records.length) return null;
  async function run(view: boolean) {
    const win = view ? window.open("", "_blank") : null;
    setBusy(true);
    setError("");
    try {
      if (view && !win) throw new Error();
      const pdf = (await import("pdfmake/build/pdfmake")).default;
      const normal = location.origin + "/nanum/NanumGothic-Regular.ttf",
        bold = location.origin + "/nanum/NanumGothic-Bold.ttf";
      const doc = pdf.createPdf(await definition(records, topic), undefined, {
        Nanum: { normal, bold, italics: normal, bolditalics: bold },
      });
      const blob = await new Promise<Blob>((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error()), 90000);
        doc.getBlob((b) => {
          clearTimeout(timeout);
          resolve(b);
        });
      });
      const url = URL.createObjectURL(blob);
      if (win) win.location.replace(url);
      else {
        const a = document.createElement("a");
        a.href = url;
        a.download = "연구노트_" + (topic?.name || records[0].project) + ".pdf";
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 180000);
    } catch {
      win?.close();
      setError("출력 준비에 실패했습니다. 첨부 이미지와 팝업 설정을 확인해 주세요.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void run(true)}>
        {busy ? "준비 중…" : preview ? "출력 미리보기" : "인쇄 / 미리보기"}
      </button>
      {!preview && (
        <button type="button" disabled={busy} onClick={() => void run(false)}>
          연구노트 PDF ↓
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </>
  );
}

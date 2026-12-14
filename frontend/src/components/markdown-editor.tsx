"use client";

import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import { Bold, Code2, Heading1, Heading2, Heading3, Heading4, ImagePlus, Italic, Link2, List, ListOrdered, Pilcrow, Quote, Redo2, Undo2 } from "lucide-react";
import { ChangeEvent, useEffect, useRef } from "react";
import { acceptsFile } from "./file-picker";
import { documentHtml } from "@/lib/document-html";
import { upload } from "@/lib/api";
import { ResizableImage } from "@/components/resizable-image";

const imageTypes = "image/jpeg,image/png,image/gif,image/webp";

export default function RichTextEditor({ value = "", onChange, onUploaded }: { value?: string; onChange: (value: string) => void; onUploaded?: (id: number) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [StarterKit.configure({ link: false }), Link.configure({ openOnClick: false }), ResizableImage],
    content: documentHtml(value),
    editorProps: {
      attributes: { class: "notion-content", "aria-label": "문서 내용" },
      handleDrop(view, event, _slice, moved) {
        if (moved) return false;
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (!files.length) return false;
        event.preventDefault();
        if (files.some(file => !acceptsFile(file, imageTypes))) {
          window.alert("JPG, PNG, GIF, WebP 이미지만 첨부할 수 있습니다.");
          return true;
        }
        const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
        void (async () => {
          const images = [];
          for (const file of files) {
            const result = await upload(file);
            onUploaded?.(result.id);
            images.push({ type: "image", attrs: { src: result.url, alt: result.name, width: 100 } });
          }
          editorRef.current?.chain().focus().insertContentAt(position, images).run();
        })().catch((reason) => window.alert(reason instanceof Error ? reason.message : "이미지를 업로드하지 못했습니다."));
        return true;
      },
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  });

  const activeTools = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      paragraph: Boolean(current?.isActive("paragraph")),
      h1: Boolean(current?.isActive("heading", { level: 1 })),
      h2: Boolean(current?.isActive("heading", { level: 2 })),
      h3: Boolean(current?.isActive("heading", { level: 3 })),
      h4: Boolean(current?.isActive("heading", { level: 4 })),
      bold: Boolean(current?.isActive("bold")),
      italic: Boolean(current?.isActive("italic")),
      bulletList: Boolean(current?.isActive("bulletList")),
      orderedList: Boolean(current?.isActive("orderedList")),
      blockquote: Boolean(current?.isActive("blockquote")),
      codeBlock: Boolean(current?.isActive("codeBlock")),
      link: Boolean(current?.isActive("link")),
    }),
  });

  useEffect(() => { editorRef.current = editor; }, [editor]);

  if (!editor) return <div className="notion-editor loading-editor"></div>;

  async function addImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    if (!acceptsFile(file, imageTypes)) return window.alert("JPG, PNG, GIF, WebP 이미지만 첨부할 수 있습니다.");
    try {
      const result = await upload(file);
      onUploaded?.(result.id);
      editor?.chain().focus().setImage({ src: result.url, alt: result.name }).run();
    } catch (reason) {
      window.alert(reason instanceof Error ? reason.message : "이미지를 업로드하지 못했습니다.");
    }
  }
  function addLink() {
    if (!editor) return;
    const previous = editor.getAttributes("link").href as string | undefined;
    const href = window.prompt("연결할 주소를 입력하세요.", previous ?? "https://");
    if (href === null) return;
    if (!href.trim()) editor.chain().focus().unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: href.trim() }).run();
  }

  const tool = (label: string, active: boolean, action: () => void, icon: React.ReactNode) => <button type="button" aria-label={label} aria-pressed={active} title={label} className={active ? "active" : ""} onClick={action}>{icon}</button>;
  return <div className="notion-editor"><div className="notion-toolbar">
    {tool("본문", Boolean(activeTools?.paragraph), () => editor.chain().focus().setParagraph().run(), <Pilcrow />)}
    {tool("제목 1", Boolean(activeTools?.h1), () => editor.chain().focus().toggleHeading({ level: 1 }).run(), <Heading1 />)}
    {tool("제목 2", Boolean(activeTools?.h2), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), <Heading2 />)}
    {tool("제목 3", Boolean(activeTools?.h3), () => editor.chain().focus().toggleHeading({ level: 3 }).run(), <Heading3 />)}
    {tool("제목 4", Boolean(activeTools?.h4), () => editor.chain().focus().toggleHeading({ level: 4 }).run(), <Heading4 />)}
    {tool("굵게", Boolean(activeTools?.bold), () => editor.chain().focus().toggleBold().run(), <Bold />)}
    {tool("기울임", Boolean(activeTools?.italic), () => editor.chain().focus().toggleItalic().run(), <Italic />)}
    {tool("글머리 목록", Boolean(activeTools?.bulletList), () => editor.chain().focus().toggleBulletList().run(), <List />)}
    {tool("번호 목록", Boolean(activeTools?.orderedList), () => editor.chain().focus().toggleOrderedList().run(), <ListOrdered />)}
    {tool("인용", Boolean(activeTools?.blockquote), () => editor.chain().focus().toggleBlockquote().run(), <Quote />)}
    {tool("코드", Boolean(activeTools?.codeBlock), () => editor.chain().focus().toggleCodeBlock().run(), <Code2 />)}
    {tool("링크", Boolean(activeTools?.link), addLink, <Link2 />)}
    {tool("이미지", false, () => fileInput.current?.click(), <ImagePlus />)}
    <span></span>
    {tool("실행 취소", false, () => editor.chain().focus().undo().run(), <Undo2 />)}
    {tool("다시 실행", false, () => editor.chain().focus().redo().run(), <Redo2 />)}
    <input ref={fileInput} hidden type="file" accept={imageTypes} aria-label="본문 이미지" onChange={(event) => void addImage(event)} />
  </div><EditorContent editor={editor} /></div>;
}

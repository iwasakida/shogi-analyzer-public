"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GuideShot } from "./content";
import styles from "./guide.module.css";

type Line = { d: string; x1: number; y1: number; x2: number; y2: number };

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** 左に写真、右に吹き出し。広い画面では写真上の番号から吹き出しへ線を引く。 */
export function GuideFigure({ shot: source }: { shot: GuideShot }) {
  // 番号は写真の上から順に振る（線が交差しにくくなる）
  const shot = { ...source, notes: [...source.notes].sort((a, b) => Math.abs(a.y - b.y) < 2.5 ? a.x - b.x : a.y - b.y) };
  const rootRef = useRef<HTMLElement>(null);
  const pinRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const noteRefs = useRef<Array<HTMLLIElement | null>>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [active, setActive] = useState<number | null>(null);

  useIsoLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = root.getBoundingClientRect();
      setSize({ width: box.width, height: box.height });
      // 吹き出しが写真の横に並ぶときだけ線を引く（縦に積むスマホ幅では引かない）
      const first = noteRefs.current[0];
      const shotBox = root.querySelector("img")?.getBoundingClientRect();
      if (!first || !shotBox || first.getBoundingClientRect().left < shotBox.right) { setLines([]); return; }
      setLines(shot.notes.map((_, index) => {
        const pin = pinRefs.current[index]?.getBoundingClientRect();
        const note = noteRefs.current[index]?.getBoundingClientRect();
        if (!pin || !note) return { d: "", x1: 0, y1: 0, x2: 0, y2: 0 };
        const x1 = pin.left + pin.width / 2 - box.left, y1 = pin.top + pin.height / 2 - box.top;
        const x2 = note.left - box.left - 2, y2 = note.top + Math.min(26, note.height / 2) - box.top;
        const bend = Math.max(40, (x2 - x1) * 0.45);
        return { d: `M${x2},${y2} C${x2 - bend},${y2} ${x1 + bend},${y1} ${x1 + 13},${y1}`, x1, y1, x2, y2 };
      }));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    window.addEventListener("resize", schedule);
    schedule();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener("resize", schedule); };
  }, [source]);

  const markerId = `guide-arrow-${shot.id}`;
  return <figure ref={rootRef} className={`${styles.figure} ${shot.phone ? styles.phoneFigure : ""}`}>
    <div className={styles.shotColumn}>
      <div className={`${styles.shot} ${shot.phone ? styles.phoneShot : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.src} alt={shot.alt} width={shot.width} height={shot.height} loading="lazy" decoding="async" />
        {shot.notes.map((note, index) => <span
          key={index}
          ref={element => { pinRefs.current[index] = element; }}
          className={`${styles.pin} ${active === index ? styles.pinActive : ""}`}
          style={{ left: `${note.x}%`, top: `${note.y}%` }}
          aria-hidden="true"
          onMouseEnter={() => setActive(index)}
          onMouseLeave={() => setActive(null)}
        >{index + 1}</span>)}
      </div>
      {shot.caption && <figcaption className={styles.caption}>{shot.caption}</figcaption>}
    </div>
    <ol className={styles.notes} aria-label={`${shot.alt}の説明`}>
      {shot.notes.map((note, index) => <li
        key={index}
        ref={element => { noteRefs.current[index] = element; }}
        className={`${styles.note} ${active === index ? styles.noteActive : ""}`}
        onMouseEnter={() => setActive(index)}
        onMouseLeave={() => setActive(null)}
      >
        <span className={styles.noteNumber} aria-hidden="true">{index + 1}</span>
        <div><strong>{note.title}</strong><p>{note.body}</p></div>
      </li>)}
    </ol>
    {lines.length > 0 && <svg className={styles.lines} width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden="true">
      <defs>
        <marker id={markerId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className={styles.arrowHead} />
        </marker>
      </defs>
      {lines.map((line, index) => line.d && <g key={index} className={`${styles.line} ${active === index ? styles.lineActive : ""} ${active !== null && active !== index ? styles.lineDim : ""}`}>
        <path d={line.d} markerEnd={`url(#${markerId})`} />
        <circle cx={line.x2} cy={line.y2} r="3" />
      </g>)}
    </svg>}
  </figure>;
}

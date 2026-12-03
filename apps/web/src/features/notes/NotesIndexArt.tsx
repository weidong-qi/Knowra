import { useId, type CSSProperties } from 'react';
import type { Tag } from '@study-accelerator/web-core';
import { tagColorStyle } from '../tags';
import { normalizeTagColor } from '../tags/tagColor';
import type { IndexItem } from './notesIndexPresentation';
import { DEFAULT_NOTES_INDEX_APPEARANCE, type FileIconStyle } from './notesIndexAppearanceModel';
import { notePreview } from './NotesIndexItemMeta';
import styles from './NotesIndexArt.module.css';

/** Decorative paper marks describe no invented content type and expose no extra controls. */
export function NotesIndexArt({
  item,
  tags = [],
  cover = false,
  fileIconStyle = DEFAULT_NOTES_INDEX_APPEARANCE.fileIconStyle,
  folderStyle = 'illustrated',
  noteCount = 0
}: {
  item: IndexItem;
  tags?: Tag[];
  cover?: boolean;
  fileIconStyle?: FileIconStyle;
  folderStyle?: 'illustrated' | 'paper';
  noteCount?: number;
}) {
  const uid = useId().replace(/:/g, '');
  const gradientId = `ni-folder-${uid}`;
  const backGradientId = `ni-folder-back-${uid}`;
  const auraGradientId = `ni-aura-${uid}`;
  const clipId = `ni-doc-clip-${uid}`;
  const bandClipId = `ni-band-clip-${uid}`;
  const bandGradientId = `ni-band-grad-${uid}`;
  const frostFilterId = `ni-frost-${uid}`;
  const folder = item.kind === 'folder';
  const pdf = item.kind === 'note' && item.note.contentKind === 'pdf';
  const text = folder ? '' : notePreview(item.note);
  const tagColor = tags[0]?.color;
  const hasTagColor = !folder && Boolean(tagColor) && normalizeTagColor(tagColor) !== 'neutral';
  const color = folder ? 'folder' : hasTagColor ? tagColor : 'neutral';
  const lengths = text
    ? text
        .match(/.{1,28}/g)
        ?.slice(0, 5)
        .map(line => 12 + line.length) || []
    : [34, 28, 38, 25];
  if (folder && folderStyle === 'paper')
    return (
      <span
        className={`${styles.art} ${styles.cover}`}
        data-color="folder"
        data-art-kind="folder"
        data-folder-style="paper"
        aria-hidden="true"
      >
        {noteCount > 0 ? <span className={styles.folderPeek} /> : null}
        <span className={styles.folderSheet}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
            <path d="M0 10a8 8 0 0 1 8-8h30l8 10h46a8 8 0 0 1 8 8V100H0Z" />
          </svg>
          <span className={styles.folderSheetLines}>
            <i />
            <i style={{ width: '90%' }} />
            <i style={{ width: '70%' }} />
          </span>
        </span>
      </span>
    );
  if (pdf && cover)
    return (
      <span
        className={`${styles.art} ${styles.cover}`}
        data-color="pdf"
        data-art-kind="pdf"
        data-pdf-style="stack"
        aria-hidden="true"
      >
        <span className={styles.pdfMark}>PDF</span>
        <span className={styles.pdfPages}>
          {[false, true, false].map((front, index) => (
            <span key={index} className={styles.pdfPageShadow}>
              <span className={styles.pdfPage}>
                {front ? (
                  <>
                    <em>PDF</em>
                    <i style={{ width: '88%' }} />
                    <i style={{ width: '70%' }} />
                    <b />
                    <i style={{ width: '80%' }} />
                  </>
                ) : (
                  <>
                    <i style={{ width: '60%' }} />
                    <i style={{ width: '88%' }} />
                    <i style={{ width: '74%' }} />
                    <b />
                  </>
                )}
              </span>
            </span>
          ))}
        </span>
      </span>
    );
  const italic = fileIconStyle === 'italic';
  const poster = fileIconStyle === 'poster';
  const glassWrap = fileIconStyle === 'wrap' && !cover;
  const wrapV2 = fileIconStyle === 'wrap-v2';
  const radius = italic ? 2 : wrapV2 ? 9 : 7;
  const paperCount = !noteCount ? 0 : noteCount < 3 ? 1 : noteCount < 8 ? 2 : 3;
  return (
    <span
      className={`${styles.art} ${cover && !pdf ? styles.cover : ''}`}
      data-file-icon-style={!folder && !cover ? fileIconStyle : undefined}
      data-color={color}
      data-has-tag-color={hasTagColor ? 'true' : undefined}
      style={hasTagColor || (!folder && !cover) ? tagColorStyle(tagColor, '--art-color') : undefined}
      data-art-kind={folder ? 'folder' : pdf ? 'pdf' : 'document'}
      data-folder-style={folder ? 'illustrated' : undefined}
      aria-hidden="true"
    >
      {folder ? (
        <svg className={styles.folder} width="84" height="70" viewBox="0 0 72 62" fill="none">
          <defs>
            <linearGradient id={backGradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" className={styles.folderBackStart} />
              <stop offset="100%" className={styles.folderBackEnd} />
            </linearGradient>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles.folderStart} />
              <stop offset="100%" className={styles.folderEnd} />
            </linearGradient>
          </defs>
          <path
            className={styles.folderBack}
            fill={`url(#${backGradientId})`}
            d="M4 11C4 7.686 6.686 5 10 5H24.2C25.9 5 27.5 5.8 28.5 7.2L30.8 10.4C31.4 11.2 32.3 11.6 33.3 11.6H62C65.314 11.6 68 14.286 68 17.6V51C68 54.314 65.314 57 62 57H10C6.686 57 4 54.314 4 51V11Z"
          />
          {Array.from({ length: paperCount }, (_, index) => {
            const offset = paperCount - 1 - index;
            const x = 10 + offset * 3;
            const y = 14 - offset * 2;
            const width = 52 - offset * 6;
            const isTop = offset === 0;
            return (
              <g key={index} data-folder-paper>
                <rect
                  className={isTop ? styles.folderPaper : styles.folderPaperBack}
                  x={x}
                  y={y}
                  width={width}
                  height="26"
                  rx="3.5"
                />
                {isTop ? (
                  <>
                    <rect className={styles.folderPaperLine} x={x + 5} y={y + 4} width="18" height="1.8" rx="0.9" />
                    <circle className={styles.folderPaperDot} cx={x + width - 6.5} cy={y + 4.9} r="1.5" />
                  </>
                ) : null}
              </g>
            );
          })}
          <rect
            className={styles.folderFront}
            x="4"
            y="20"
            width="64"
            height="37"
            rx="6.5"
            fill={`url(#${gradientId})`}
          />
          <rect className={styles.folderEdge} x="4.5" y="20.5" width="63" height="36" rx="6" fill="none" />
          <line className={styles.folderAccentBar} x1="12" y1="50" x2="26" y2="50" />
        </svg>
      ) : (
        <span className={glassWrap ? styles.glassStack : styles.flatStack}>
          <svg className={styles.document} width="60" height="76" viewBox="0 0 60 76" fill="none">
            <defs>
              <clipPath id={clipId}>
                <rect x="4" y="5" width="52" height="66" rx={radius} />
              </clipPath>
              {wrapV2 ? (
                <>
                  <clipPath id={bandClipId}>
                    <rect x="4" y="39" width="52" height="36" />
                  </clipPath>
                  <linearGradient id={bandGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" className={styles.v2BandTop} />
                    <stop offset="100%" className={styles.v2BandBottom} />
                  </linearGradient>
                  <filter id={frostFilterId} x="-35%" y="-35%" width="170%" height="170%">
                    <feGaussianBlur stdDeviation="4.5" />
                  </filter>
                </>
              ) : null}
              {['sun', 'sky'].map(layer => (
                <radialGradient
                  key={layer}
                  id={`${auraGradientId}-${layer}`}
                  className={layer === 'sun' ? styles.sun : styles.sky}
                >
                  <stop offset="14%" stopColor="currentColor" />
                  <stop offset="96%" stopColor="currentColor" stopOpacity="0" />
                </radialGradient>
              ))}
            </defs>
            {pdf && (
              <>
                <rect className={styles.pdfBack} x="4" y="5" width="52" height="66" rx={radius} />
                <rect className={styles.pdfMiddle} x="4" y="5" width="52" height="66" rx={radius} />
              </>
            )}
            <g clipPath={`url(#${clipId})`}>
              <rect className={styles.paper} x="4" y="5" width="52" height="66" />
              <g className={styles.auraDome}>
                <ellipse
                  cx={italic ? 46 : 30}
                  cy={wrapV2 ? 66 : 77}
                  rx={italic ? 44 : wrapV2 ? 40 : 42}
                  ry={italic ? 38 : wrapV2 ? 32 : 46}
                  fill={`url(#${auraGradientId}-sky)`}
                />
                <ellipse
                  cx={italic ? 19 : 30}
                  cy={italic ? 81 : wrapV2 ? 69 : 76}
                  rx={italic ? 35 : wrapV2 ? 33 : 32}
                  ry={italic ? 40 : wrapV2 ? 24 : 29}
                  fill={`url(#${auraGradientId}-sun)`}
                />
              </g>
              {italic && !pdf && <rect className={styles.binding} x="4" y="5" width="1.6" height="66" />}
              <text
                className={styles.paperTitle}
                x={poster ? 30 : wrapV2 ? 11.5 : 10}
                y={italic ? 29 : poster ? 40 : wrapV2 ? 20.5 : 22}
                textAnchor={poster ? 'middle' : 'start'}
              >
                {pdf ? 'PDF' : 'Aa'}
              </text>
              {italic ? (
                <rect className={styles.metaRule} x="10" y="34" width="13" height="0.7" />
              ) : poster ? (
                <>
                  <rect className={styles.metaRule} x="11" y="15" width="12" height="1.4" rx=".7" />
                  <text className={styles.printCode} x="49" y="17" textAnchor="end">
                    {pdf ? 'DOC' : '01'}
                  </text>
                </>
              ) : wrapV2 ? (
                <>
                  <circle className={pdf ? styles.v2PdfDot : styles.v2MetaDot} cx="46.5" cy="17.2" r="2" />
                  <path className={styles.v2PrintLines} d="M12 26.5h25 M12 31.5h16" />
                  <g className={styles.paperBand}>
                    <g clipPath={`url(#${bandClipId})`} filter={`url(#${frostFilterId})`}>
                      <g className={styles.auraDome}>
                        <ellipse cx="30" cy="66" rx="42" ry="33" fill={`url(#${auraGradientId}-sky)`} />
                        <ellipse cx="30" cy="69" rx="35" ry="25" fill={`url(#${auraGradientId}-sun)`} />
                      </g>
                    </g>
                    <rect x="4" y="39" width="52" height="36" fill={`url(#${bandGradientId})`} />
                    <path className={styles.bandEdge} d="M4 39.5h52" />
                    <path className={styles.v2BandShadow} d="M4 40.5h52" />
                    <text className={styles.v2PrintCode} x="11.5" y="63.5">
                      {pdf ? 'ARCHIVE' : 'NOTE'}
                    </text>
                    <rect
                      className={pdf ? styles.v2PdfBar : styles.v2MetaBar}
                      x="39.5"
                      y="61.8"
                      width="9"
                      height="1.8"
                      rx=".9"
                    />
                  </g>
                </>
              ) : (
                <>
                  <circle className={styles.sunDot} cx="47" cy="16" r="1.8" />
                  <path className={styles.printLines} d="M12 28h24 M12 33h15" />
                </>
              )}
            </g>
            <rect className={styles.paperBorder} x="4.5" y="5.5" width="51" height="65" rx={radius} />
          </svg>
          {glassWrap && (
            <span className={styles.glassSleeve}>
              <span>{pdf ? 'ARCHIVE' : 'NOTE'}</span>
            </span>
          )}
        </span>
      )}
      {cover && !folder && !pdf ? (
        <span className={styles.sheet}>
          <span className={styles.sheetTitle} />
          {lengths.map((length, index) => (
            <span
              key={index}
              className={styles.sheetLine}
              style={{ '--line-width': `${length * 2}%` } as CSSProperties}
            />
          ))}
        </span>
      ) : null}
    </span>
  );
}

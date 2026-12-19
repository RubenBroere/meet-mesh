import { useId, useState } from 'react';
import { Link2, Unlink2 } from 'lucide-react';

export const BUFFER_PRESET_MINUTES = [0, 5, 10, 15, 30] as const;

interface DirectModeProps {
  mode: 'direct';
  beforeMinutes: number;
  afterMinutes: number;
  onChange: (beforeMinutes: number, afterMinutes: number) => void;
  compact?: boolean;
  hideCaption?: boolean;
}

interface InheritModeProps {
  mode: 'inherit';
  beforeText: string;
  afterText: string;
  inheritedBefore: number | null;
  inheritedAfter: number | null;
  inheritedSourceLabel: string;
  onChange: (beforeText: string, afterText: string) => void;
  disabled?: boolean;
  compact?: boolean;
  hideCaption?: boolean;
}

export type EventBufferFieldsProps = DirectModeProps | InheritModeProps;

export function parseOptionalBufferText(
  raw: string,
  label: string,
): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null, error: null };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 180) {
    return { value: null, error: `${label} must be a whole number between 0 and 180.` };
  }
  return { value: parsed, error: null };
}

export function EventBufferFields(props: EventBufferFieldsProps) {
  const compact = props.compact ?? false;
  const disabled = props.mode === 'inherit' ? (props.disabled ?? false) : false;

  const initialLinked =
    props.mode === 'direct'
      ? props.beforeMinutes === props.afterMinutes
      : props.beforeText.trim() === props.afterText.trim();

  const [linked, setLinked] = useState(initialLinked);

  const beforeId = useId();
  const afterId = useId();
  const combinedId = useId();

  const handleToggleLink = () => {
    if (disabled) return;
    if (!linked) {
      // Sync after -> before (or if before is empty in inherit mode, use after)
      if (props.mode === 'direct') {
        props.onChange(props.beforeMinutes, props.beforeMinutes);
      } else {
        const synced = props.beforeText.trim() !== '' ? props.beforeText : props.afterText;
        props.onChange(synced, synced);
      }
      setLinked(true);
    } else {
      setLinked(false);
    }
  };

  const handlePresetClick = (minutes: number) => {
    if (disabled) return;
    if (props.mode === 'direct') {
      props.onChange(minutes, minutes);
    } else {
      const str = String(minutes);
      props.onChange(str, str);
    }
  };

  const handleClearToInherit = () => {
    if (disabled || props.mode !== 'inherit') return;
    props.onChange('', '');
  };

  const activeSymmetricMinutes: number | null = (() => {
    if (props.mode === 'direct') {
      return props.beforeMinutes === props.afterMinutes ? props.beforeMinutes : null;
    }
    const b = props.beforeText.trim();
    const a = props.afterText.trim();
    if (b === '' || a === '' || b !== a) return null;
    const n = Number(b);
    return Number.isInteger(n) ? n : null;
  })();

  const isUsingInherited =
    props.mode === 'inherit' &&
    props.beforeText.trim() === '' &&
    props.afterText.trim() === '';

  const beforePlaceholder =
    props.mode === 'inherit'
      ? props.inheritedBefore !== null
        ? `${props.inheritedSourceLabel} (${props.inheritedBefore}m)`
        : 'Inherit'
      : undefined;

  const afterPlaceholder =
    props.mode === 'inherit'
      ? props.inheritedAfter !== null
        ? `${props.inheritedSourceLabel} (${props.inheritedAfter}m)`
        : 'Inherit'
      : undefined;

  const combinedPlaceholder =
    props.mode === 'inherit'
      ? props.inheritedBefore !== null && props.inheritedAfter !== null
        ? props.inheritedBefore === props.inheritedAfter
          ? `${props.inheritedSourceLabel} (${props.inheritedBefore}m)`
          : `${props.inheritedSourceLabel} (${props.inheritedBefore}m / ${props.inheritedAfter}m)`
        : 'Inherit'
      : undefined;

  const inputClass = compact
    ? 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-40'
    : 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-40';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-slate-200">Event Buffers</div>
          {!props.hideCaption && (
            <p className="text-[11px] text-slate-400">
              Time kept free before and after busy calendar events (prep, travel, or wrap-up).
            </p>
          )}
        </div>

        <button
          type="button"
          disabled={disabled}
          aria-pressed={linked}
          onClick={handleToggleLink}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
            linked
              ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25'
              : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white'
          }`}
          title={
            linked
              ? 'Before and after buffers are linked — click to set separately'
              : 'Before and after buffers are separate — click to link them'
          }
        >
          {linked ? (
            <Link2 className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Unlink2 className="h-3 w-3" aria-hidden="true" />
          )}
          {linked ? 'Linked' : 'Split before / after'}
        </button>
      </div>

      {linked ? (
        <div>
          <label htmlFor={combinedId} className="mb-1 block text-xs font-medium text-slate-300">
            Before &amp; after events (min)
          </label>
          <input
            id={combinedId}
            type="number"
            min={0}
            max={180}
            step={1}
            disabled={disabled}
            placeholder={combinedPlaceholder}
            value={props.mode === 'direct' ? props.beforeMinutes : props.beforeText}
            onChange={(e) => {
              if (props.mode === 'direct') {
                const next = Number(e.target.value);
                props.onChange(next, next);
              } else {
                props.onChange(e.target.value, e.target.value);
              }
            }}
            className={inputClass}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={beforeId} className="mb-1 block text-xs font-medium text-slate-300">
              Before event (min)
            </label>
            <input
              id={beforeId}
              type="number"
              min={0}
              max={180}
              step={1}
              disabled={disabled}
              placeholder={beforePlaceholder}
              value={props.mode === 'direct' ? props.beforeMinutes : props.beforeText}
              onChange={(e) => {
                if (props.mode === 'direct') {
                  props.onChange(Number(e.target.value), props.afterMinutes);
                } else {
                  props.onChange(e.target.value, props.afterText);
                }
              }}
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor={afterId} className="mb-1 block text-xs font-medium text-slate-300">
              After event (min)
            </label>
            <input
              id={afterId}
              type="number"
              min={0}
              max={180}
              step={1}
              disabled={disabled}
              placeholder={afterPlaceholder}
              value={props.mode === 'direct' ? props.afterMinutes : props.afterText}
              onChange={(e) => {
                if (props.mode === 'direct') {
                  props.onChange(props.beforeMinutes, Number(e.target.value));
                } else {
                  props.onChange(props.beforeText, e.target.value);
                }
              }}
              className={inputClass}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-500">Presets:</span>
        {BUFFER_PRESET_MINUTES.map((mins) => {
          const isActive = activeSymmetricMinutes === mins;
          return (
            <button
              key={mins}
              type="button"
              disabled={disabled}
              onClick={() => handlePresetClick(mins)}
              title={`Set event buffer to ${mins} minutes before and after`}
              className={`rounded-md border px-2 py-0.5 font-medium tabular-nums transition disabled:opacity-40 ${
                isActive
                  ? 'border-indigo-500/50 bg-indigo-600/25 text-indigo-200'
                  : 'border-slate-700/80 bg-slate-800/70 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {mins}m
            </button>
          );
        })}
        {props.mode === 'inherit' && !isUsingInherited && (
          <button
            type="button"
            disabled={disabled}
            onClick={handleClearToInherit}
            className="rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
          >
            Inherit
          </button>
        )}
      </div>
    </div>
  );
}

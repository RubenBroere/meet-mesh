import { useId, useState } from 'react';
import { SegmentedControl } from './ui/SegmentedControl';

export const BUFFER_PRESET_MINUTES = [0, 5, 10, 15, 30] as const;

type LinkMode = 'linked' | 'split';

const LINK_MODE_OPTIONS = [
  { value: 'linked' as const, label: 'Linked' },
  { value: 'split' as const, label: 'Split' },
];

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

  const handleLinkModeChange = (nextMode: LinkMode) => {
    if (disabled) return;
    const nextLinked = nextMode === 'linked';
    if (nextLinked === linked) return;

    if (nextLinked) {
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
    ? 'input-well !h-[28px] font-mono text-[12px] num'
    : 'input-well font-mono num';

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12px] font-bold text-ink-primary">Event buffers</div>
          {!props.hideCaption && (
            <p className="text-[11px] leading-[16px] text-ink-muted">
              Time kept free before and after busy calendar events (prep, travel, or wrap-up).
            </p>
          )}
        </div>

        <div className={disabled ? 'pointer-events-none opacity-45' : ''}>
          <SegmentedControl
            options={LINK_MODE_OPTIONS}
            value={linked ? 'linked' : 'split'}
            onChange={handleLinkModeChange}
            ariaLabel="Buffer link mode"
            mode="toggle"
          />
        </div>
      </div>

      {linked ? (
        <div>
          <label
            htmlFor={combinedId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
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
            <label
              htmlFor={beforeId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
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
            <label
              htmlFor={afterId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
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

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-ink-muted">Presets:</span>
        <div className="segmented" role="group" aria-label="Event buffer presets">
          {BUFFER_PRESET_MINUTES.map((mins) => {
            const isActive = activeSymmetricMinutes === mins;
            return (
              <button
                key={mins}
                type="button"
                disabled={disabled}
                aria-pressed={isActive}
                onClick={() => handlePresetClick(mins)}
                title={`Set event buffer to ${mins} minutes before and after`}
                className={`segmented-btn font-mono text-[11px] num ${
                  isActive ? 'segmented-btn-active' : ''
                }`}
              >
                {mins}m
              </button>
            );
          })}
        </div>
        {props.mode === 'inherit' && !isUsingInherited && (
          <button
            type="button"
            disabled={disabled}
            onClick={handleClearToInherit}
            className="btn btn-sm"
          >
            Inherit
          </button>
        )}
      </div>
    </div>
  );
}

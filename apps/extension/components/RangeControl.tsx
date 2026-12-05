interface RangeControlProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  minLabel?: string;
  maxLabel?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export default function RangeControl({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  minLabel,
  maxLabel,
  disabled = false,
  onChange,
}: RangeControlProps) {
  return (
    <div className="range-control">
      <div className="control-header">
        <label htmlFor={id}>{label}</label>

        <span>
          {value}{unit}
        </span>
      </div>

      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) =>
          onChange(Number(event.target.value))
        }
      />

      <div className="range-labels">
        <span>{minLabel ?? `${min}${unit}`}</span>
        <span>{maxLabel ?? `${max}${unit}`}</span>
      </div>
    </div>
  );
}

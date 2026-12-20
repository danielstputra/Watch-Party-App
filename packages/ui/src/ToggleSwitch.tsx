import React from "react";

export interface ToggleSwitchProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

/**
 * Accessible toggle switch (R-51) with 44px hit target and smooth thumb slide.
 */
export function ToggleSwitch({
  id,
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: ToggleSwitchProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-1">
      <label
        htmlFor={id}
        className={`flex flex-col flex-1 select-none ${
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
        }`}
      >
        <span className="text-sm font-medium text-[var(--text-primary)]">{label}</span>
        {description && (
          <span className="text-xs text-[var(--text-secondary)] mt-0.5">{description}</span>
        )}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`sr-focus relative inline-flex items-center shrink-0 h-7 w-12 rounded-full border transition-colors duration-150 ${
          disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
        } ${
          checked
            ? "bg-[var(--accent)] border-[var(--accent)]"
            : "bg-[var(--surface-panel)] border-[var(--border-strong)]"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-5 w-5 rounded-full transition-transform duration-150 ${
            checked
              ? "translate-x-6 bg-[var(--accent-fg)]"
              : "translate-x-0.5 bg-[var(--text-secondary)]"
          }`}
        />
      </button>
    </div>
  );
}

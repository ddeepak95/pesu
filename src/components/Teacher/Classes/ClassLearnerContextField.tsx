import { useId } from "react";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  compact?: boolean;
}

const hint = "Describe the grade level, curriculum, or region. AI tutors and activity generators use this to tailor their responses.";

export default function ClassLearnerContextField({ value, onChange, disabled, compact = false }: Props) {
  const id = useId();
  const hintId = id + "-hint";
  const Control = compact ? Input : Textarea;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>Class learner context (optional)</Label>
        {compact && <InfoTooltip text={hint} ariaLabel="About class learner context" />}
      </div>
      <Control
        id={id}
        aria-describedby={hintId}
        value={compact ? value.replace(/\r\n|[\r\n]/g, " ") : value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        placeholder="Grade 6 students following the CBSE curriculum in Tamil Nadu"
      />
      <p id={hintId} className={compact ? "sr-only" : "text-sm text-muted-foreground"}>
        {hint}
      </p>
    </div>
  );
}

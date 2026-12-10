import {Input} from '@/ui/input'
import {FormRow} from '@/ui/form-row'
export function InviteParticipantFields({label,onLabel,canSubmit,onCanSubmit,showSubmission,disabled}:{label:string;onLabel:(value:string)=>void;canSubmit:boolean;onCanSubmit:(value:boolean)=>void;showSubmission:boolean;disabled:boolean}){
 return <div className="space-y-3">
  <FormRow label="Professional label (optional)" htmlFor="invite-professional">
    <Input id="invite-professional" maxLength={80} value={label} disabled={disabled}
      placeholder="e.g. Landscape architect" onChange={e=>onLabel(e.target.value)}/>
  </FormRow>
  {showSubmission && <>
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" checked={canSubmit} disabled={disabled}
        aria-describedby="invite-submission-help" onChange={e=>onCanSubmit(e.target.checked)}/>
      Can submit deliverables
    </label>
    <p id="invite-submission-help" className="text-xs text-[var(--color-text-muted)]">
      They can upload draft drawings under Design → Consultant submissions. The project team reviews and publishes them.
    </p>
  </>}
 </div>
}

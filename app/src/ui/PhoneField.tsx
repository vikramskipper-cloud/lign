import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type RefObject } from 'react'
import { getCountries, getCountryCallingCode, type CountryCode } from 'libphonenumber-js/max'
import { defaultPhoneCountry, isPhoneInputTooLong, parseContactPhone, PHONE_ERROR, validContactPhone, type PhoneRegion } from '@/lib/phoneNumbers'
import { Select } from './select'
import './phone-field.css'

const names = new Intl.DisplayNames(undefined, { type: 'region' })
const countryOptions = getCountries().map((country) => {
  const name = names.of(country) ?? country
  return { value: country, label: `${name} (+${getCountryCallingCode(country)})`, searchText: country }
}).sort((a, b) => a.label.localeCompare(b.label))

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'className'> & {
  label: string
  value?: string
  defaultValue?: string
  onChange?: (value: string, valid: boolean) => void
  regional?: PhoneRegion
  inputRef?: RefObject<HTMLInputElement>
  inputClassName?: string
  fieldClassName?: string
  labelClassName?: string
  preserveExisting?: boolean
  showValidation?: boolean
}

export function PhoneField({
  label, value, defaultValue = '', onChange, name, id, regional, inputRef, inputClassName,
  fieldClassName, labelClassName, disabled, readOnly, required, preserveExisting = false, showValidation = false,
  'aria-describedby': describedBy, 'aria-invalid': invalid, onBlur, onInvalid, ...inputProps
}: Props) {
  const uid = useId()
  const inputId = id ?? uid
  const hintId = inputId + '-validation'
  const ownInput = useRef<HTMLInputElement>(null)
  const input = inputRef ?? ownInput
  const [draft, setDraft] = useState(defaultValue)
  const [countryChoice, setCountryChoice] = useState<CountryCode>()
  const [touched, setTouched] = useState(false)
  const raw = value ?? draft
  const international = raw.trim().startsWith('+')
  const parsed = international ? parseContactPhone(raw) : undefined
  const country = parsed?.country ?? countryChoice ?? defaultPhoneCountry(regional)
  const number = validContactPhone(raw, country)
  const legacy = preserveExisting && countryChoice === undefined && raw === defaultValue
  const error = raw.trim() && !number && !legacy ? PHONE_ERROR : ''
  const showError = (touched || showValidation) && Boolean(error)
  const displayed = international && number && parsed?.country
    ? parsed.country === 'IN'
      ? parsed.nationalNumber + (parsed.ext ? ' ext. ' + parsed.ext : '')
      : parsed.formatNational()
    : raw

  useLayoutEffect(() => {
    input.current?.setCustomValidity(error)
  }, [error, input])

  function change(text: string, nextCountry: CountryCode) {
    const parsedValue = validContactPhone(text, nextCountry)
    const nextValue = parsedValue ?? text
    setDraft(nextValue)
    onChange?.(nextValue, !text.trim() || Boolean(parsedValue))
  }

  return <div className={`phone-field ${fieldClassName ?? ''}`}>
    <label htmlFor={inputId} className={labelClassName}>{label}</label>
    <div className="phone-field-controls">
      <Select label={label + ' country code'} triggerLabel={'+' + getCountryCallingCode(country)}
        value={country} options={countryOptions} searchable searchPlaceholder="Search countries or codes"
        disabled={disabled || readOnly} onChange={(nextCountry) => {
          setCountryChoice(nextCountry)
          const national = parsed
            ? parsed.nationalNumber + (parsed.ext ? ' ext. ' + parsed.ext : '')
            : raw
          change(isPhoneInputTooLong(national, nextCountry) ? '' : national, nextCountry)
        }} />
      <input {...inputProps} id={inputId} ref={input} className={inputClassName}
        type="tel" inputMode="tel" autoComplete="tel-national" maxLength={40}
        disabled={disabled} readOnly={readOnly} required={required}
        aria-invalid={invalid || showError || undefined}
        aria-describedby={[describedBy, showError ? hintId : ''].filter(Boolean).join(' ') || undefined}
        value={displayed}
        onChange={(event) => {
          const text = event.target.value
          const shorteningExisting = text.length < displayed.length && isPhoneInputTooLong(raw, country)
          if (isPhoneInputTooLong(text, country) && !shorteningExisting) return
          change(text, country)
        }}
        onBlur={(event) => { setTouched(true); onBlur?.(event) }}
        onInvalid={(event) => { setTouched(true); onInvalid?.(event) }} />
      {name && <input type="hidden" name={name} value={legacy ? raw : number ?? raw} disabled={disabled} />}
    </div>
    {showError && <small id={hintId} className="phone-field-error" role="alert">{PHONE_ERROR}</small>}
  </div>
}

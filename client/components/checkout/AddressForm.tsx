'use client';

import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import type { AddressFormValues } from '@/lib/validation/address';

export type AddressFormErrors = Partial<Record<keyof AddressFormValues, string>>;

interface AddressFormProps {
  idPrefix: string;
  values: AddressFormValues;
  errors: AddressFormErrors;
  disabled?: boolean;
  /**
   * Checkout requires the structured city/district field — the server derives
   * the delivery zone from it. The account address book keeps it optional.
   */
  requireCity?: boolean;
  onChange: (field: keyof AddressFormValues, value: string) => void;
  /** Validate the touched field (inline feedback on blur). */
  onBlurField?: (field: keyof AddressFormValues) => void;
}

/**
 * Checkout shipping fields — exactly what the store needs to deliver and to
 * confirm the order by phone: full name, Bangladeshi mobile number, the
 * address itself and (for checkout) the city/district used for the delivery
 * zone and estimate.
 */
export function AddressForm({
  idPrefix,
  values,
  errors,
  disabled = false,
  requireCity = false,
  onChange,
  onBlurField,
}: AddressFormProps) {
  return (
    <div className="grid gap-4">
      <Input
        id={`${idPrefix}-fullName`}
        label="Full name"
        autoComplete="name"
        required
        disabled={disabled}
        value={values.fullName}
        error={errors.fullName}
        onChange={(event) => onChange('fullName', event.target.value)}
        onBlur={() => onBlurField?.('fullName')}
      />
      <Input
        id={`${idPrefix}-phone`}
        label="Phone number"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="01XXXXXXXXX"
        hint="We will call this number to confirm your order."
        required
        disabled={disabled}
        value={values.phone}
        error={errors.phone}
        onChange={(event) => onChange('phone', event.target.value)}
        onBlur={() => onBlurField?.('phone')}
      />
      <Textarea
        id={`${idPrefix}-line1`}
        label="Address"
        autoComplete="street-address"
        placeholder="House, road, area"
        rows={3}
        required
        disabled={disabled}
        value={values.line1}
        error={errors.line1}
        onChange={(event) => onChange('line1', event.target.value)}
        onBlur={() => onBlurField?.('line1')}
      />
      {requireCity ? (
        <Input
          id={`${idPrefix}-city`}
          label="City / district"
          autoComplete="address-level2"
          required
          disabled={disabled}
          hint="Used to calculate your delivery charge and estimate."
          value={values.city ?? ''}
          error={errors.city}
          onChange={(event) => onChange('city', event.target.value)}
          onBlur={() => onBlurField?.('city')}
        />
      ) : null}
    </div>
  );
}

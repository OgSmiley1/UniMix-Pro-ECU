import React from 'react';
import { LEXUS_IS_VARIANTS, LexusIsVariant } from '../../lib/vehicles/lexus-is';
import { Btn, C, Card, Heading } from './ui';

interface Props {
  vin: string | null;
  cals: { id: string; cvn?: string }[];
  variant: LexusIsVariant | null;
  onPick: (v: LexusIsVariant | null) => void;
}

export const VehiclePanel: React.FC<Props> = ({ vin, cals, variant, onPick }) => (
  <section className="grid gap-3">
    <Heading title="Your car" note={vin ? `VIN ${vin}` : 'This car did not give its VIN, which is common on GCC models. Choose it by hand.'} />
    {cals.length > 0 && <p className="text-[13px] break-all" style={{ color: C.dim }}>Engine software: {cals.map((c) => c.id).join(', ')}</p>}
    {variant ? (
      <Card>
        <div className="text-[16px] font-bold">{variant.engine}</div>
        <p className="text-[13px] mt-1 leading-relaxed" style={{ color: C.soft }}>
          {variant.years[0]} to {variant.years[1]}. {variant.transmission}. {variant.notes}
        </p>
        <Btn className="mt-3" onClick={() => onPick(null)}>Choose another</Btn>
      </Card>
    ) : (
      <Card className="!p-0 overflow-hidden">
        {LEXUS_IS_VARIANTS.map((v, i) => (
          <button key={v.id} onClick={() => onPick(v)} className="w-full text-left min-h-[56px] px-4 py-2" style={{ borderTop: i ? `1px solid ${C.line}` : 'none' }}>
            <div className="text-[15px] font-semibold">{v.engine}</div>
            <div className="text-[13px]" style={{ color: C.dim }}>{v.years[0]} to {v.years[1]}, {v.market.join(', ')}</div>
          </button>
        ))}
      </Card>
    )}
  </section>
);

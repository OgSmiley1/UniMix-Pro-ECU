import React from 'react';
import { LEXUS_IS_VARIANTS, LexusIsVariant, matchVariants } from '../../lib/vehicles/lexus-is';

interface Props {
  vin: string | null;
  cals: { id: string; cvn?: string }[];
  protocol: string;
  variant: LexusIsVariant | null;
  onPick: (v: LexusIsVariant | null) => void;
}

export const VehiclePanel: React.FC<Props> = ({ vin, cals, protocol, variant, onPick }) => {
  const ranked = matchVariants(vin);
  const ambiguous = ranked.length > 1 && ranked[0].score === ranked[1].score;

  return (
    <section className="p-5 grid md:grid-cols-2 gap-4">
      <div className="rounded-2xl p-4" style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.1)' }}>
        <h3 className="text-[10px] font-black tracking-[0.3em] uppercase" style={{ color: '#6B8A95' }}>
          Vehicle identity
        </h3>
        <div className="mt-3 grid gap-2 text-[11px]">
          <Row k="VIN" v={vin || '—'} />
          <Row k="Protocol" v={protocol || '—'} />
          {cals.length === 0 && <Row k="Calibration" v="—" />}
          {cals.map((c, i) => (
            <Row key={i} k={`CAL-ID ${i + 1}`} v={c.id} tag={c.cvn} />
          ))}
        </div>
      </div>

      <div className="rounded-2xl p-4" style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.1)' }}>
        <h3 className="text-[10px] font-black tracking-[0.3em] uppercase" style={{ color: '#6B8A95' }}>
          Confirmed profile
        </h3>
        {variant ? (
          <div className="mt-3 text-[11px]" style={{ color: '#D9E6EA' }}>
            <div className="font-black tracking-wider text-[14px]" style={{ color: '#E7F8F4' }}>
              {variant.engine}
            </div>
            <div className="mt-0.5" style={{ color: '#6B8A95' }}>
              {variant.years[0]}–{variant.years[1]} · {variant.market.join(' / ')} · {variant.generation}
            </div>
            <div className="mt-2" style={{ color: '#D9E6EA' }}>
              {variant.transmission}
            </div>
            <div className="mt-1 text-[10px]" style={{ color: '#6B8A95' }}>
              ECU: {variant.ecu}
            </div>
            {variant.notes && (
              <div className="mt-2 text-[10px]" style={{ color: '#9EB7BF' }}>
                {variant.notes}
              </div>
            )}
            <button
              onClick={() => onPick(null)}
              className="mt-3 text-[10px] font-mono tracking-widest uppercase"
              style={{ color: '#65D6C2' }}
            >
              Change profile →
            </button>
          </div>
        ) : (
          <div className="mt-3">
            {ambiguous && (
              <div className="text-[10px] mb-2" style={{ color: '#F2B64A' }}>
                VIN hint matches more than one variant. Pick the one on your scanner.
              </div>
            )}
            <div className="grid gap-1 max-h-80 overflow-y-auto pr-1">
              {LEXUS_IS_VARIANTS.map((v) => (
                <button
                  key={v.id}
                  onClick={() => onPick(v)}
                  className="text-left rounded-xl p-2 text-[11px]"
                  style={{
                    background: '#132124',
                    border: '1px solid rgba(101,214,194,0.08)',
                    color: '#D9E6EA',
                  }}
                >
                  <div className="font-black">{v.engine}</div>
                  <div className="text-[9px] font-mono tracking-widest" style={{ color: '#6B8A95' }}>
                    {v.years[0]}–{v.years[1]} · {v.market.join('/')} · {v.engineCode}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

const Row: React.FC<{ k: string; v: string; tag?: string }> = ({ k, v, tag }) => (
  <div className="flex items-start justify-between gap-3">
    <span className="text-[9px] font-mono tracking-[0.25em] uppercase pt-0.5" style={{ color: '#5B7680' }}>
      {k}
    </span>
    <span
      className="font-mono font-black tracking-wider text-right"
      style={{ color: '#E7F8F4', wordBreak: 'break-all' }}
    >
      {v}
      {tag && (
        <span className="ml-2 text-[9px]" style={{ color: '#6B8A95' }}>
          ({tag})
        </span>
      )}
    </span>
  </div>
);

export default VehiclePanel;

import { useEffect } from 'react';
import { Download, Printer, X } from 'lucide-react';
import {
  downloadShippingLabelPdf,
  type ShippingLabelData,
} from '../lib/shippingLabel';

interface ShippingLabelModalProps {
  label: ShippingLabelData | null;
  onClose: () => void;
}

export function ShippingLabelModal({ label, onClose }: ShippingLabelModalProps) {
  useEffect(() => {
    if (!label) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [label, onClose]);

  if (!label) return null;

  const totalUnits = label.items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shipping-label-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div>
            <h2
              id="shipping-label-modal-title"
              className="text-base font-bold font-display text-slate-950"
            >
              Shipping Label Preview · {label.orderNumber}
            </h2>
            <p className="text-xs text-slate-500">
              Seller Shipment: {label.sellerStoreName}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadShippingLabelPdf(label)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close shipping label preview"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 bg-slate-100/70">
          <div
            id="ssc-printable-label"
            className="bg-white border-2 border-slate-900 rounded-lg overflow-hidden shadow-xs text-slate-900"
          >
            {/* Brand Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-lg bg-blue-700 flex items-center justify-center font-extrabold font-display text-xs tracking-tight text-white shrink-0"
                  aria-hidden="true"
                >
                  SSC
                </div>
                <div>
                  <p className="text-lg font-extrabold font-display tracking-tight leading-none">
                    SSC BRAND
                  </p>
                  <p className="text-[11px] text-slate-300 mt-1 tracking-wide uppercase">
                    Official Dispatch &amp; Shipping Label
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[10px] text-slate-400 uppercase tracking-wider">Status</p>
                <p className="text-xs font-bold tracking-wide">{label.shippingStatus}</p>
              </div>
            </div>

            {/* Order & Tracking Grid */}
            <div className="grid sm:grid-cols-2 border-b border-slate-300">
              <div className="p-4 sm:border-r border-b sm:border-b-0 border-slate-300 space-y-1">
                <p className="text-[11px] font-semibold text-slate-500 uppercase">
                  Order Number / ID
                </p>
                <p className="text-base font-bold font-mono text-slate-950">
                  {label.orderNumber}
                </p>
                <p className="text-xs font-mono text-slate-600 break-all">{label.orderId}</p>
                <p className="text-xs text-slate-500 pt-1">Date: {label.orderDateLabel}</p>
              </div>
              <div className="p-4 space-y-1">
                <p className="text-[11px] font-semibold text-slate-500 uppercase">
                  Courier &amp; Tracking ID
                </p>
                <p className="text-base font-bold text-slate-950">{label.courierName}</p>
                <p className="text-sm font-mono font-bold text-blue-800 break-all">
                  {label.trackingId}
                </p>
                <p className="text-xs text-slate-600 pt-1">{label.paymentLabel}</p>
              </div>
            </div>

            {/* Delivery Address */}
            <div className="p-4 bg-slate-50 border-b border-slate-300 space-y-1">
              <p className="text-[11px] font-bold text-blue-700 uppercase tracking-wide">
                Deliver To (Customer)
              </p>
              <p className="text-base font-bold text-slate-950">{label.customerName}</p>
              <p className="text-sm text-slate-700">{label.addressLine1}</p>
              <p className="text-sm font-semibold text-slate-900">{label.cityStatePostal}</p>
              <p className="text-xs font-semibold text-slate-800 pt-0.5">
                Phone: {label.phone}
              </p>
            </div>

            {/* Shipped By & Items */}
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  <span className="text-slate-500">Shipped By Seller:</span>{' '}
                  <strong className="text-slate-900">{label.sellerStoreName}</strong>
                </span>
                <span className="font-semibold text-slate-700 tabular-nums">
                  Total Units: {totalUnits}
                </span>
              </div>

              <table className="w-full text-left text-xs border border-slate-200 rounded overflow-hidden">
                <thead className="bg-slate-100 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Product Name</th>
                    <th className="py-2 px-3 font-semibold text-right">Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {label.items.map((item, idx) => (
                    <tr key={`${item.productId}_${idx}`}>
                      <td className="py-2 px-3 font-medium text-slate-900">{item.title}</td>
                      <td className="py-2 px-3 font-bold text-slate-950 text-right tabular-nums">
                        {item.quantity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="pt-2 border-t border-dashed border-slate-300 flex items-center justify-between text-[11px] font-mono text-slate-600">
                <span>AWB: {label.trackingId}</span>
                <span>SSC BRAND Verified Dispatch</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

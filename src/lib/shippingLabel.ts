import { jsPDF } from 'jspdf';
import { formatDate } from './assets';
import type { Order, OrderItem, OrderShipment } from '../types/marketplace';

export interface ShippingLabelData {
  orderId: string;
  orderNumber: string;
  orderDateLabel: string;
  sellerId: string;
  sellerStoreName: string;
  shippingStatus: string;
  courierName: string;
  trackingId: string;
  paymentLabel: string;
  customerName: string;
  phone: string;
  addressLine1: string;
  cityStatePostal: string;
  items: OrderItem[];
}

const CONFIRMED_OR_BEYOND = new Set([
  'confirmed',
  'packed',
  'shipped',
  'in_transit',
  'delivered',
]);

export function isShippingLabelReady(
  order: Order,
  shipment?: OrderShipment | null,
  courierOverride?: string,
  trackingOverride?: string,
): { ready: boolean; reason?: string } {
  if (order.status === 'cancelled') {
    return { ready: false, reason: 'Cancelled orders cannot generate labels.' };
  }
  if (order.paymentMethod !== 'COD' && order.paymentStatus !== 'paid') {
    return { ready: false, reason: 'Online payment verification required first.' };
  }

  const effectiveStatus = shipment?.shippingStatus || order.status;
  if (!CONFIRMED_OR_BEYOND.has(effectiveStatus)) {
    return { ready: false, reason: 'Confirm the order first to unlock shipping labels.' };
  }

  const courier = (courierOverride ?? shipment?.courierName ?? '').trim();
  const tracking = (trackingOverride ?? shipment?.trackingId ?? '').trim();
  if (courier.length < 2 || tracking.length < 3) {
    return {
      ready: false,
      reason: 'Enter Courier Name and Tracking ID to generate a shipping label.',
    };
  }

  const addr = order.shippingAddress;
  if (!addr?.fullName || !addr?.line1 || !addr?.phone || !addr?.postalCode) {
    return { ready: false, reason: 'Customer delivery address is incomplete.' };
  }

  return { ready: true };
}

export function buildShippingLabelData(params: {
  order: Order;
  sellerId: string;
  shipment?: OrderShipment | null;
  courierOverride?: string;
  trackingOverride?: string;
}): ShippingLabelData {
  const { order, sellerId, shipment, courierOverride, trackingOverride } = params;
  // Strictly isolate line items to only the target seller's items
  const sellerItems = order.items.filter((item) => item.sellerId === sellerId);
  const sellerStoreName =
    shipment?.sellerStoreName ||
    sellerItems[0]?.sellerStoreName ||
    'SSC BRAND Partner';

  const courierName = (courierOverride ?? shipment?.courierName ?? '').trim();
  const trackingId = (trackingOverride ?? shipment?.trackingId ?? '').trim();
  const effectiveStatus = shipment?.shippingStatus || order.status;

  const paymentLabel =
    order.paymentMethod === 'COD'
      ? `Cash on Delivery (${order.paymentStatus === 'paid' ? 'Collected' : 'Collect on Delivery'})`
      : `Prepaid (${order.paymentMethod})`;

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderDateLabel: formatDate(order.createdAt),
    sellerId,
    sellerStoreName,
    shippingStatus: effectiveStatus.replace('_', ' ').toUpperCase(),
    courierName,
    trackingId,
    paymentLabel,
    customerName: order.shippingAddress.fullName,
    phone: order.shippingAddress.phone,
    addressLine1: order.shippingAddress.line1,
    cityStatePostal: `${order.shippingAddress.city}, ${order.shippingAddress.state} - ${order.shippingAddress.postalCode}`,
    items: sellerItems,
  };
}

export function formatShippingStatusLabel(status: string): string {
  switch (status) {
    case 'awaiting_payment':
      return 'Awaiting Payment';
    case 'payment_failed':
      return 'Payment Failed';
    case 'placed':
      return 'Placed';
    case 'confirmed':
      return 'Confirmed';
    case 'packed':
      return 'Packed';
    case 'shipped':
      return 'Shipped';
    case 'in_transit':
      return 'In Transit';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status;
  }
}

export function downloadShippingLabelPdf(label: ShippingLabelData): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a5',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 10;
  const contentWidth = pageWidth - margin * 2;
  let y = 12;

  // Outer Label Border
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.rect(margin - 2, 8, contentWidth + 4, 192);

  // Header Banner with Vector SSC BRAND Logo Mark
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, y, contentWidth, 18, 'F');

  doc.setFillColor(29, 78, 216);
  doc.roundedRect(margin + 3, y + 3, 12, 12, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('SSC', margin + 9, y + 10.5, { align: 'center' });

  doc.setFontSize(14);
  doc.text('SSC BRAND', margin + 18, y + 9.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(203, 213, 225);
  doc.text('OFFICIAL DISPATCH & SHIPPING LABEL', margin + 18, y + 14.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(label.shippingStatus, pageWidth - margin - 3, y + 10.5, { align: 'right' });

  y += 22;

  // Order & Dispatch Metadata Box
  doc.setTextColor(15, 23, 42);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(margin, y, contentWidth, 24);
  doc.line(margin + contentWidth / 2, y, margin + contentWidth / 2, y + 24);

  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('ORDER NUMBER / ID', margin + 3, y + 5);
  doc.text('COURIER & TRACKING ID', margin + contentWidth / 2 + 3, y + 5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(label.orderNumber, margin + 3, y + 10.5);
  doc.text(label.courierName, margin + contentWidth / 2 + 3, y + 10.5);

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.text(label.orderId.slice(0, 26), margin + 3, y + 15.5);
  doc.text(label.trackingId, margin + contentWidth / 2 + 3, y + 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(`Date: ${label.orderDateLabel}`, margin + 3, y + 21);
  doc.text(label.paymentLabel.slice(0, 32), margin + contentWidth / 2 + 3, y + 21);

  y += 28;

  // Deliver To Block
  doc.setFillColor(248, 250, 252);
  doc.rect(margin, y, contentWidth, 34, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(29, 78, 216);
  doc.text('DELIVER TO (CUSTOMER)', margin + 3, y + 5.5);

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(label.customerName, margin + 3, y + 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const addrLines = doc.splitTextToSize(label.addressLine1, contentWidth - 6) as string[];
  doc.text(addrLines.slice(0, 2), margin + 3, y + 17.5);
  doc.setFont('helvetica', 'bold');
  doc.text(label.cityStatePostal, margin + 3, y + 26.5);
  doc.text(`Phone: ${label.phone}`, margin + 3, y + 31.5);

  y += 38;

  // Shipped By (Seller Store)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('SHIPPED BY SELLER', margin, y + 3);
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(label.sellerStoreName, margin, y + 8);

  y += 12;

  // Authorized Shipment Items Table
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, contentWidth, 7, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text('PRODUCT NAME', margin + 3, y + 4.8);
  doc.text('QTY', pageWidth - margin - 3, y + 4.8, { align: 'right' });

  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);

  for (const item of label.items.slice(0, 8)) {
    const titleLines = doc.splitTextToSize(item.title, contentWidth - 22) as string[];
    const rowHeight = Math.max(8, titleLines.length * 4.5 + 3);
    if (y + rowHeight > 176) break;

    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentWidth, rowHeight);
    doc.text(titleLines, margin + 3, y + 5);
    doc.setFont('helvetica', 'bold');
    doc.text(String(item.quantity), pageWidth - margin - 3, y + 5, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    y += rowHeight;
  }

  // Tracking Barcode-style Reference Strip at Footer
  const footerY = 181;
  doc.setDrawColor(15, 23, 42);
  doc.line(margin, footerY - 3, pageWidth - margin, footerY - 3);

  let barX = margin + 4;
  const seedStr = `${label.orderNumber}-${label.trackingId}`;
  for (let i = 0; i < 42 && barX < pageWidth - margin - 6; i++) {
    const code = seedStr.charCodeAt(i % seedStr.length);
    const barW = (code % 3 === 0 ? 1.4 : 0.7);
    doc.setFillColor(15, 23, 42);
    doc.rect(barX, footerY, barW, 10, 'F');
    barX += barW + (code % 2 === 0 ? 1.1 : 0.7);
  }

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(`AWB / TRACKING: ${label.trackingId}`, margin + 4, footerY + 14.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('SSC BRAND Verified Shipment', pageWidth - margin - 2, footerY + 14.5, {
    align: 'right',
  });

  const safeSlug = label.sellerStoreName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  doc.save(`SSC-Label-${label.orderNumber}-${safeSlug || 'shipment'}.pdf`);
}

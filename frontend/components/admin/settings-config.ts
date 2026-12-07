import type { LucideIcon } from "lucide-react";
import { Building, Coins, Gift, Monitor, Receipt, ShoppingBag } from "lucide-react";

/**
 * How each business setting (backend settings.service registry) is edited.
 * A field edits the whole value (scalar settings) or one property (`prop`) of
 * an object setting.
 */
export type SettingField = {
  /** Unique form field id. */
  id: string;
  key: string;
  prop?: string;
  label: string;
  description?: string;
  placeholder?: string;
  full?: boolean;
} & (
  | { type: "switch" }
  | {
      type: "text";
      max: number;
      required?: boolean;
      nullable?: boolean;
      multiline?: boolean;
      pattern?: { regex: RegExp; message: string };
      uppercase?: boolean;
    }
  | { type: "email" }
  | { type: "integer"; min: number; max: number; suffix?: string }
  | { type: "decimal" }
  | { type: "select"; options: Array<{ value: string; label: string }> }
);

export interface SettingSection {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  fields: SettingField[];
}

export const SETTING_SECTIONS: SettingSection[] = [
  {
    id: "business",
    title: "Business profile",
    description: "Printed on receipts and invoices.",
    icon: Building,
    fields: [
      {
        id: "profileName",
        key: "business.profile",
        prop: "name",
        label: "Trading name",
        type: "text",
        max: 200,
        required: true,
      },
      {
        id: "profileLegalName",
        key: "business.profile",
        prop: "legalName",
        label: "Legal name",
        type: "text",
        max: 200,
        nullable: true,
      },
      {
        id: "profileTin",
        key: "business.profile",
        prop: "tinNumber",
        label: "TIN number",
        type: "text",
        max: 50,
        nullable: true,
      },
      {
        id: "profilePhone",
        key: "business.profile",
        prop: "phone",
        label: "Phone",
        type: "text",
        max: 30,
        nullable: true,
      },
      {
        id: "profileEmail",
        key: "business.profile",
        prop: "email",
        label: "Email",
        type: "email",
      },
      {
        id: "profileAddress",
        key: "business.profile",
        prop: "address",
        label: "Address",
        type: "text",
        max: 255,
        nullable: true,
        full: true,
      },
    ],
  },
  {
    id: "money",
    title: "Currency & tax",
    description: "How amounts are shown and how prices relate to tax.",
    icon: Coins,
    fields: [
      {
        id: "currencyCode",
        key: "currency",
        prop: "code",
        label: "Currency code",
        description: "ISO code, e.g. USD.",
        type: "text",
        max: 3,
        required: true,
        uppercase: true,
        pattern: { regex: /^[A-Za-z]{3}$/, message: "Use a 3-letter code" },
      },
      {
        id: "currencySymbol",
        key: "currency",
        prop: "symbol",
        label: "Symbol",
        type: "text",
        max: 5,
        required: true,
      },
      {
        id: "currencyDecimals",
        key: "currency",
        prop: "decimals",
        label: "Decimal places",
        type: "select",
        options: [
          { value: "0", label: "0 (1,234)" },
          { value: "1", label: "1 (1,234.5)" },
          { value: "2", label: "2 (1,234.50)" },
          { value: "3", label: "3 (1,234.500)" },
        ],
      },
      {
        id: "pricesIncludeTax",
        key: "tax.pricesIncludeTax",
        label: "Selling prices include tax",
        description: "Turn on if shelf prices already contain VAT/TOT.",
        type: "switch",
        full: true,
      },
    ],
  },
  {
    id: "pos",
    title: "Point of sale",
    description: "Rules for the till.",
    icon: Monitor,
    fields: [
      {
        id: "requireOpenShift",
        key: "pos.requireOpenShift",
        label: "Require an open cash shift",
        description: "Cashiers must open a shift before they can sell.",
        type: "switch",
        full: true,
      },
    ],
  },
  {
    id: "sales",
    title: "Sales & returns",
    description: "Credit, cancellations and the return window.",
    icon: ShoppingBag,
    fields: [
      {
        id: "allowCreditSales",
        key: "sales.allowCreditSales",
        label: "Allow credit sales",
        description: "Customers with an account can buy now and pay later.",
        type: "switch",
        full: true,
      },
      {
        id: "cancellationAuth",
        key: "sales.cancellationRequiresAuthorization",
        label: "Cancelling a sale needs a supervisor",
        description: "Completed sales can only be cancelled with supervisor sign-off.",
        type: "switch",
        full: true,
      },
      {
        id: "returnWindowDays",
        key: "sales.returnWindowDays",
        label: "Return window",
        description: "Days after purchase that returns are accepted (0 to 365).",
        type: "integer",
        min: 0,
        max: 365,
        suffix: "days",
      },
    ],
  },
  {
    id: "receipts",
    title: "Receipts",
    description: "Text and layout of printed receipts.",
    icon: Receipt,
    fields: [
      {
        id: "receiptHeader",
        key: "receipt",
        prop: "header",
        label: "Header",
        placeholder: "e.g. Open daily 8am – 10pm",
        type: "text",
        max: 200,
        nullable: true,
        multiline: true,
        full: true,
      },
      {
        id: "receiptFooter",
        key: "receipt",
        prop: "footer",
        label: "Footer",
        type: "text",
        max: 200,
        nullable: true,
        multiline: true,
        full: true,
      },
      {
        id: "receiptTaxBreakdown",
        key: "receipt",
        prop: "showTaxBreakdown",
        label: "Show tax breakdown",
        description: "Print the tax per rate under the totals.",
        type: "switch",
        full: true,
      },
    ],
  },
  {
    id: "loyalty",
    title: "Loyalty",
    description: "Points customers earn and redeem.",
    icon: Gift,
    fields: [
      {
        id: "loyaltyEnabled",
        key: "loyalty",
        prop: "enabled",
        label: "Enable loyalty points",
        type: "switch",
        full: true,
      },
      {
        id: "loyaltyEarn",
        key: "loyalty",
        prop: "pointsPerCurrencyUnit",
        label: "Points per currency unit spent",
        description: "e.g. 0.01 = one point per 100 spent.",
        type: "decimal",
      },
      {
        id: "loyaltyRedeem",
        key: "loyalty",
        prop: "redeemValuePerPoint",
        label: "Value of one point",
        description: "Amount a point is worth when redeemed.",
        type: "decimal",
      },
    ],
  },
];

import type { FaqEntry } from './types.ts';

export const INVENTORY_FAQ: FaqEntry[] = [
  {
    id: 'inventory-add-product',
    portal: 'inventory',
    topic: 'Add products',
    questions: [
      'How do I add a product?',
      'How do I add a new SKU?',
      'How do I publish my products to shoppers?',
      'What do I enter when creating a product?',
    ],
    answer:
      'Open Inventory and add a product with its SKU or barcode and name. Set the unit, cost, selling price, stock count and reorder alert. Turn on Public to show it to nearby shoppers. The extra fields change with your business type.',
    answerSw:
      'Fungua Hisa kisha ongeza bidhaa pamoja na SKU au msimbopau na jina. Weka kipimo, gharama, bei ya kuuza, idadi ya hisa na tahadhari ya kuagiza upya. Washa Umma ili bidhaa ionekane kwa wanunuzi walio karibu. Sehemu za ziada hubadilika kulingana na aina ya biashara yako.',
    related: ['inventory-low-stock', 'business-stock-safeguards'],
    links: ['business:inventory'],
  },
  {
    id: 'inventory-low-stock',
    portal: 'inventory',
    topic: 'Low stock',
    questions: [
      'How do I know when stock is running low?',
      'Where are the low stock alerts?',
      'How do I set a reorder level?',
      'What does reorder capital mean?',
    ],
    answer:
      'Each product has a reorder alert level. The inventory summary shows tracked SKUs, low-stock alerts, reorder capital and stock valuation, and low-stock rows are highlighted in the product table.',
    answerSw:
      'Kila bidhaa ina kiwango cha tahadhari ya kuagiza upya. Muhtasari wa hisa unaonyesha SKU zinazofuatiliwa, tahadhari za hisa chache, mtaji wa kuagiza upya na thamani ya hisa, na safu za hisa chache huangaziwa kwenye jedwali la bidhaa.',
    related: ['inventory-restock'],
    links: ['business:inventory', 'business:purchases'],
  },
  {
    id: 'inventory-restock',
    portal: 'inventory',
    topic: 'Restocking',
    questions: [
      'How do I record new stock from a supplier?',
      'How do I restock?',
      'Where do I log a delivery?',
      'How do I update the cost price after a delivery?',
    ],
    answer:
      'Open Purchases and Restocking and log the delivery. In a resale business, a restock adds to the product stock and updates the weighted unit cost. You can also capture the supplier KRA PIN and invoice details for eTIMS.',
    answerSw:
      'Fungua Manunuzi na Kuongeza Hisa kisha rekodi mzigo uliopokelewa. Kwenye biashara ya kuuza upya, kuongeza hisa huongeza idadi ya bidhaa na husasisha wastani wa gharama ya kila kimoja. Unaweza pia kuweka PIN ya KRA ya msambazaji na maelezo ya ankara kwa eTIMS.',
    related: ['inventory-low-stock', 'inventory-valuation'],
    links: ['business:purchases', 'business:inventory'],
  },
  {
    id: 'inventory-valuation',
    portal: 'inventory',
    topic: 'Stock valuation',
    questions: [
      'How is my stock valued?',
      'Where do I see the value of my inventory?',
      'What are cost layers?',
      'Where do I set standard cost?',
    ],
    answer:
      'Open Inventory Valuation in ERP. Its tabs are Valuation and Layers, Policies and Std Cost, Receipts, COGS and NRV, and GIT and Consignment.',
    answerSw:
      'Fungua Thamani ya Hisa ndani ya ERP. Vichupo vyake ni Thamani na Tabaka, Sera na Gharama Sanifu, Risiti, COGS na NRV, na GIT na Mali ya Dhamana.',
    related: ['inventory-stocktake', 'acct-statements'],
    links: ['business:erp:inventory_valuation'],
  },
  {
    id: 'inventory-stocktake',
    portal: 'inventory',
    topic: 'Stocktake',
    questions: [
      'How do I count my stock?',
      'Where is the stocktake?',
      'How do I manage more than one store room?',
    ],
    answer:
      'Open Warehouse and Stocktake in ERP to manage storage locations and count stock.',
    answerSw:
      'Fungua Ghala na Hesabu ya Hisa ndani ya ERP ili kusimamia maeneo ya kuhifadhi na kuhesabu hisa.',
    related: ['inventory-valuation'],
    links: ['business:erp:warehouse'],
  },
  {
    id: 'inventory-downgrade-frozen',
    portal: 'inventory',
    topic: 'Plan limits',
    questions: [
      'Why can I not edit some of my products?',
      'Why are some products read-only?',
      'Did I lose products after downgrading?',
    ],
    answer:
      'When a paid plan ends and the account returns to Free, products above the Free limit become read-only. They are not deleted, and upgrading makes them editable again.',
    answerSw:
      'Mpango uliolipiwa ukiisha na akaunti kurudi Free, bidhaa zilizozidi kikomo cha Free huwa za kusoma tu. Hazifutwi, na kupandisha mpango huzifanya ziweze kuhaririwa tena.',
    related: ['business-plans-trial'],
    links: ['business:inventory', 'business:more'],
  },
];

import type { PortalPreset } from '../types/pdf';

export const QUICK_SIZE_TARGETS: Array<{ label: string; value: string; unit: 'KB' | 'MB' }> = [
  { label: '100 KB', value: '100', unit: 'KB' },
  { label: '200 KB', value: '200', unit: 'KB' },
  { label: '300 KB', value: '300', unit: 'KB' },
  { label: '500 KB', value: '500', unit: 'KB' },
  { label: '1 MB', value: '1', unit: 'MB' },
];

export const PORTAL_PRESETS: PortalPreset[] = [
  {
    id: 'govt-100kb',
    title: 'Government & Visa Portal',
    organizationContext: 'Strict 100 KB ceiling · Text forms & certificates',
    targetValue: '100',
    targetUnit: 'KB',
    colorMode: 'crisp-bw',
    priority: 'sharp-text',
    description:
      'Cleans gray scanner paper backgrounds to pure white and maximizes text contrast so multi-page forms stay legible under 100 KB.',
  },
  {
    id: 'academic-200kb',
    title: 'University & Job Application',
    organizationContext: '200 KB upload limit · Transcripts & resumes',
    targetValue: '200',
    targetUnit: 'KB',
    colorMode: 'grayscale',
    priority: 'balanced',
    description:
      'Converts scanned pages to crisp luminance grayscale, allocating extra byte budget to preserve fine print, tables, and signatures.',
  },
  {
    id: 'banking-300kb',
    title: 'Banking & KYC Identity',
    organizationContext: '300 KB limit · Passports, IDs & colored seals',
    targetValue: '300',
    targetUnit: 'KB',
    colorMode: 'color',
    priority: 'smooth-photos',
    description:
      'Retains full RGB color fidelity for official ink stamps, holograms, and portrait photos while staying safely under 300 KB.',
  },
  {
    id: 'email-500kb',
    title: 'Fast Email Attachment',
    organizationContext: '500 KB budget · Contracts & signed invoices',
    targetValue: '500',
    targetUnit: 'KB',
    colorMode: 'color',
    priority: 'balanced',
    description:
      'Balances color preservation and clean typography for multi-page contracts sent over mobile networks or shared inboxes.',
  },
  {
    id: 'archive-1mb',
    title: 'High-Clarity Legal Archive',
    organizationContext: '1 MB ceiling · Dense multi-page packets',
    targetValue: '1',
    targetUnit: 'MB',
    colorMode: 'color',
    priority: 'sharp-text',
    description:
      'Maintains high DPI across long scanned packets while stripping bloated raw scanner streams down to a compact 1 MB footprint.',
  },
];

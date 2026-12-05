import {
  Combine,
  FileImage,
  ImagePlus,
  LayoutGrid,
  Scissors,
  Shield,
  Stamp,
} from 'lucide-react';
import type { PdfToolId } from '../types/pdf';

export interface ToolNavEntry {
  id: PdfToolId;
  label: string;
  shortDesc: string;
  group: 'structure' | 'convert';
  icon: typeof Combine;
}

export const PDF_TOOL_CATALOG: ToolNavEntry[] = [
  {
    id: 'merge',
    label: 'Merge PDFs',
    shortDesc: 'Combine files & page subsets',
    group: 'structure',
    icon: Combine,
  },
  {
    id: 'split',
    label: 'Split & Extract',
    shortDesc: 'Ranges, every N, or single pages',
    group: 'structure',
    icon: Scissors,
  },
  {
    id: 'organize',
    label: 'Page Organizer',
    shortDesc: 'Reorder, rotate 90°, delete pages',
    group: 'structure',
    icon: LayoutGrid,
  },
  {
    id: 'images-to-pdf',
    label: 'Images to PDF',
    shortDesc: 'Pack JPG/PNG/WebP into PDF',
    group: 'convert',
    icon: ImagePlus,
  },
  {
    id: 'pdf-to-images',
    label: 'PDF to Images',
    shortDesc: 'Export pages as PNG or JPG',
    group: 'convert',
    icon: FileImage,
  },
  {
    id: 'watermark',
    label: 'Watermark & Numbers',
    shortDesc: 'Stamp text & page numbering',
    group: 'convert',
    icon: Stamp,
  },
  {
    id: 'metadata',
    label: 'Metadata & Privacy',
    shortDesc: 'Audit, edit, or strip PDF info',
    group: 'convert',
    icon: Shield,
  },
];

import React, { useState } from 'react';
import { Camera, Calendar, Palette, Tag, Sparkles, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Category } from '../../types';
import { useTranslation } from 'react-i18next';
import { auth } from '../../firebase';

const VALID_CATEGORIES: Category[] = [
  'electronics',
  'keys',
  'wallet',
  'documents',
  'clothing',
  'jewelry',
  'bags',
  'others',
];

const MAX_BASE64_LENGTH = 1_500_000;

async function encodeImageScaled(
  img: HTMLImageElement,
  maxDim: number,
  quality: number
): Promise<string> {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not prepare image for AI analysis.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const marker = 'base64,';
  const idx = dataUrl.indexOf(marker);
  if (idx === -1) {
    throw new Error('Could not encode image.');
  }
  return dataUrl.slice(idx + marker.length);
}

async function shrinkImageForAI(source: File | string): Promise<{ imageBase64: string; mimeType: 'image/jpeg' }> {
  const isFile = typeof source !== 'string';
  const srcUrl = isFile ? URL.createObjectURL(source) : source;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image. Try a JPG, PNG, or WEBP file.'));
      el.src = srcUrl;
    });
    let base64 = await encodeImageScaled(img, 1024, 0.78);
    if (base64.length > MAX_BASE64_LENGTH) {
      base64 = await encodeImageScaled(img, 800, 0.65);
    }
    if (base64.length > MAX_BASE64_LENGTH) {
      throw new Error('Image is still too large after shrinking. Please pick a smaller photo.');
    }
    return { imageBase64: base64, mimeType: 'image/jpeg' };
  } finally {
    if (isFile) {
      URL.revokeObjectURL(srcUrl);
    }
  }
}

interface Props {
  reportType: "lost" | "found";
  reportCategory: Category;
  setReportCategory: (c: Category) => void;
  reportDesc: string;
  setReportDesc: (d: string) => void;
  reportColor: string;
  setReportColor: (c: string) => void;
  reportDate: string;
  setReportDate: (d: string) => void;
  reportImage: string;
  reportImageFile: File | null;
  setReportImageFile: (file: File | null) => void;
  setReportImage: (img: string) => void;
  reportTitle: string;
  setReportTitle: (t: string) => void;
  reportLocation: string;
  setReportLocation: (l: string) => void;
}

export const ReportDetailsStep: React.FC<Props> = ({
  reportType,
  reportCategory,
  setReportCategory,
  reportDesc,
  setReportDesc,
  reportColor,
  setReportColor,
  reportDate,
  setReportDate,
  reportImage,
  reportImageFile,
  setReportImageFile,
  setReportImage,
  reportTitle,
  setReportTitle,
  reportLocation,
  setReportLocation,
}) => {
  const { t } = useTranslation();
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuccess, setAiSuccess] = useState<string | null>(null);
  
  const categories: { value: Category; label: string }[] = [
    { value: 'electronics', label: 'Electronics' },
    { value: 'keys', label: 'Keys' },
    { value: 'wallet', label: 'Wallet/Purse' },
    { value: 'documents', label: 'Documents' },
    { value: 'clothing', label: 'Clothing' },
    { value: 'jewelry', label: 'Jewelry' },
    { value: 'bags', label: 'Bags' },
    { value: 'others', label: 'Others' },
  ];

  const handleAnalyzePhoto = async () => {
    if (!reportImage && !reportImageFile) return;
    setAiError(null);
    setAiSuccess(null);

    if (!auth.currentUser) {
      setAiError('Please sign in to use AI photo scan.');
      return;
    }

    setAiLoading(true);
    try {
      const { imageBase64, mimeType } = await shrinkImageForAI(reportImageFile || reportImage);
      const token = await auth.currentUser.getIdToken();
      const response = await fetch('/api/analyze-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ imageBase64, mimeType }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 503) {
          throw new Error(data?.error || 'AI is busy, please try again in a minute');
        }
        throw new Error(data?.error || 'Could not analyze this photo. Please try again or fill in details manually.');
      }

      const filled: string[] = [];
      if (!reportTitle.trim() && typeof data.title === 'string' && data.title.trim()) {
        setReportTitle(data.title.trim());
        filled.push('Title');
      }
      if (
        reportCategory === 'others' &&
        typeof data.category === 'string' &&
        VALID_CATEGORIES.includes(data.category as Category) &&
        data.category !== 'others'
      ) {
        setReportCategory(data.category as Category);
        filled.push('Category');
      }
      if (!reportDesc.trim() && typeof data.description === 'string' && data.description.trim()) {
        setReportDesc(data.description.trim());
        filled.push('Description');
      }
      if (!reportLocation.trim() && typeof data.suggestedLocation === 'string' && data.suggestedLocation.trim()) {
        setReportLocation(data.suggestedLocation.trim());
        filled.push('Location');
      }

      if (filled.length > 0) {
        setAiSuccess(`Auto-filled empty fields: ${filled.join(', ')}. You can edit any field before submitting.`);
      } else {
        setAiSuccess('All suggested fields already have text — nothing was overwritten.');
      }
    } catch (err) {
      console.error('AI photo scan failed:', err);
      setAiError(err instanceof Error ? err.message : 'Failed to analyze image. Please fill in details manually.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-tertiary-container/10/50 rounded-xl p-6 border border-tertiary-container/50/50">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-full bg-tertiary-container/20 flex items-center justify-center text-amber-700">
            <Tag className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-headline-md font-bold text-on-surface">Item Details</h3>
            <p className="font-body-md text-sm text-on-surface-variant">Provide specific characteristics.</p>
          </div>
        </div>

        <div className="space-y-5">
          <div className="space-y-2">
            <label className="block font-label-md font-bold text-on-surface">Category</label>
            <select
              value={reportCategory}
              onChange={(e) => setReportCategory(e.target.value as Category)}
              className="w-full bg-[#fdfbf7] border border-tertiary-container/50/60 rounded-xl px-4 py-3 focus:ring-2 focus:ring-amber-500/30 outline-none text-on-surface font-body-md"
            >
              {categories.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label className="block font-label-md font-bold text-on-surface">Description</label>
            <textarea
              value={reportDesc}
              onChange={(e) => setReportDesc(e.target.value)}
              rows={4}
              placeholder="Describe the item in detail (brand, marks, contents)..."
              className="w-full bg-[#fdfbf7] border border-tertiary-container/50/60 rounded-xl px-4 py-3 focus:ring-2 focus:ring-amber-500/30 outline-none resize-none text-on-surface font-body-md"
            ></textarea>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-2">
              <label className="block font-label-md font-bold text-on-surface flex items-center gap-2">
                <Palette className="h-4 w-4 text-on-surface-variant" /> Primary Color
              </label>
              <input
                type="text"
                value={reportColor}
                onChange={(e) => setReportColor(e.target.value)}
                placeholder="e.g. Black, Red"
                className="w-full bg-[#fdfbf7] border border-tertiary-container/50/60 rounded-xl px-4 py-3 focus:ring-2 focus:ring-amber-500/30 outline-none text-on-surface font-body-md"
              />
            </div>

            <div className="space-y-2">
              <label className="block font-label-md font-bold text-on-surface flex items-center gap-2">
                <Calendar className="h-4 w-4 text-on-surface-variant" /> Date {reportType === 'lost' ? 'Lost' : 'Found'}
              </label>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="w-full bg-[#fdfbf7] border border-tertiary-container/50/60 rounded-xl px-4 py-3 focus:ring-2 focus:ring-amber-500/30 outline-none text-on-surface font-body-md"
              />
            </div>
          </div>
          
          <div className="space-y-3">
            <label className="block font-label-md font-bold text-on-surface flex items-center gap-2">
              <Camera className="h-4 w-4 text-on-surface-variant" /> Upload Image
            </label>
            <div className="border-2 border-dashed border-tertiary-container/50/80 bg-[#fdfbf7] rounded-xl p-8 text-center hover:bg-tertiary-container/10/50 transition-colors cursor-pointer relative">
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setAiError(null);
                    setAiSuccess(null);
                    setReportImageFile(file);
                    const reader = new FileReader();
                    reader.onload = (ev) => setReportImage(ev.target?.result as string);
                    reader.readAsDataURL(file);
                  }
                }}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              {reportImage ? (
                <div className="flex flex-col items-center">
                  <div className="w-24 h-24 rounded-xl overflow-hidden mb-3 border border-outline-variant">
                    <img src={reportImage} alt="Preview" className="w-full h-full object-cover" />
                  </div>
                  <span className="text-sm font-label-md text-primary">{t('report.changeImage', 'Tap to change image')}</span>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-4">
                  <div className="w-12 h-12 rounded-full bg-tertiary-container/20 flex items-center justify-center mb-3">
                    <Camera className="h-6 w-6 text-amber-600" />
                  </div>
                  <span className="font-label-md font-bold text-on-surface mb-1">{t('report.tapToUpload', 'Tap to upload photo')}</span>
                  <span className="font-body-md text-xs text-on-surface-variant">{t('report.uploadLimit', 'JPG, PNG up to 5MB')}</span>
                </div>
              )}
            </div>

            {reportImage && (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={handleAnalyzePhoto}
                  disabled={aiLoading}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-primary text-on-primary font-label-md font-bold text-sm hover:bg-primary-dim transition-colors shadow-sm disabled:opacity-60 cursor-pointer"
                >
                  {aiLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Scanning photo...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Auto-fill with AI
                    </>
                  )}
                </button>
                <p className="text-xs text-on-surface-variant">
                  Only empty fields will be filled (Category, Description, and Title/Location from Step 1).
                </p>

                {aiError && (
                  <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-error" />
                    <span>{aiError}</span>
                  </div>
                )}

                {aiSuccess && (
                  <div role="status" className="flex items-start gap-2 p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 text-xs font-medium">
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
                    <span>{aiSuccess}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

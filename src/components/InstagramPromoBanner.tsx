import { ArrowUpRight } from 'lucide-react';

export const SSC_INSTAGRAM_URL =
  'https://www.instagram.com/brand.ssc?jplx=ZXB2czZwZjVzZzB5';

interface InstagramPromoBannerProps {
  className?: string;
}

export function InstagramPromoBanner({ className = 'pt-6 pb-10' }: InstagramPromoBannerProps) {
  return (
    <section
      id="ssc-instagram-promo"
      aria-label="Follow SSC BRAND on Instagram"
      className={`max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 ${className}`}
    >
      <a
        href={SSC_INSTAGRAM_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="group block w-full bg-slate-900 hover:bg-slate-950 text-white rounded-xl border border-slate-800 p-6 sm:p-8 lg:p-10 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-6 min-w-0">
            {/* Large, Unmistakable Instagram Emblem */}
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-gradient-to-tr from-amber-500 via-pink-600 to-indigo-600 flex items-center justify-center shrink-0 shadow-sm transition-transform duration-200 group-hover:scale-105">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-9 h-9 sm:w-11 sm:h-11 text-white"
              >
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
              </svg>
            </div>

            <div className="space-y-1.5 min-w-0">
              <h2 className="font-display font-extrabold text-xl sm:text-2xl lg:text-3xl tracking-tight text-white leading-tight">
                FOLLOW SSC BRAND ON INSTAGRAM
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                @brand.ssc — New product launches, curated drops, and official brand updates.
              </p>
            </div>
          </div>

          <div className="shrink-0 flex items-center">
            <span className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-5 py-3 bg-blue-700 group-hover:bg-blue-600 text-white text-sm font-bold rounded-lg transition-colors whitespace-nowrap">
              <span>Visit @brand.ssc</span>
              <ArrowUpRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </span>
          </div>
        </div>
      </a>
    </section>
  );
}

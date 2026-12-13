import { useEffect, useRef } from "react";

/** AdSense account (same id in public/index.html and public/ads.txt). */
export const ADSENSE_CLIENT = "ca-pub-5633386719471553";

/*
 * Display ad unit shown at the bottom of content pages. Create a "display"
 * ad unit in the AdSense account and paste its slot id here; while empty,
 * no manual banner is shown (Auto ads, if enabled in AdSense, still work).
 */
export const CONTENT_AD_SLOT = "";

const AdBanner = ({ slot, format = "auto", style = {} }) => {
  const adRef = useRef(null);

  useEffect(() => {
    try {
      if (adRef.current && adRef.current.offsetWidth > 0) {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      }
    } catch (e) {
      console.error("AdSense error:", e);
    }
  }, []);

  return (
    <ins
      ref={adRef}
      className="adsbygoogle"
      style={{ display: "block", ...style }}
      data-ad-client={ADSENSE_CLIENT}
      data-ad-slot={slot}
      data-ad-format={format}
      data-full-width-responsive="true"
    />
  );
};

export default AdBanner;
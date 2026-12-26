// dummyPlane override of apps/web/src/components/T3AppIcon.tsx: dummyPlane's app icon (t3/public) in place of upstream's.
export function T3AppIcon(props: { readonly className?: string }) {
  return <img src="/apple-touch-icon.png" alt="" className={props.className} />;
}

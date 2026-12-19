import type {SVGProps} from "react";

const markPath =
  "M119 585C66 178 534 294 420 557C381 677 350 750 355 850Q383 653 522 557Q468 437 559 349A90 90 0 1 1 690 243C893 182 987 336 1106 392H1068C1025 392 1036 462 1083 462H1121Q1115 526 1065 553V609Q1065 614 1060 614H1032Q1027 614 1027 609V557H1014V609Q1014 614 1009 614H981Q976 614 976 609V557H966Q918 619 844 625C742 634 677 709 691 810C737 676 890 686 899 769Q903 811 858 811H800Q866 870 850 962H877C962 962 1006 1064 936 1064H452Q408 1064 369 1033C237 930 142 757 122 616L296 490L281 469ZM870 389A25 25 0 1 0 920 389A25 25 0 1 0 870 389Z";

const namePath =
  "M0 0H21V43L60 0H86L44 46L88 100H61L30 61L21 71V100H0ZM95 28H115V69Q115 84 128 84C138 84 144 77 144 66V28H164V100H145V91Q137 102 122 102Q95 102 95 73ZM179 28H198V37C207 23 233 22 242 39C255 18 293 21 293 53V100H273V57Q273 44 261 44C253 44 247 50 247 61V100H227V57Q227 44 215 44C205 44 199 52 199 61V100H179ZM308 28H328V100H308ZM306 6A12 12 0 1 0 330 6A12 12 0 1 0 306 6Z";

type LogoProps = Omit<SVGProps<SVGSVGElement>, "viewBox"> & {label?: string};

function readA11y(label?: string) {
  return label ? {role: "img", "aria-label": label} : {"aria-hidden": true};
}

// KumiMark is Kumi's mark alone, in its gold on any background.
export function KumiMark({label, ...props}: LogoProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="100 170 1040 910" {...readA11y(label)} {...props}>
      <path className="fill-brand-mark" fillRule="evenodd" d={markPath} />
    </svg>
  );
}

// KumiWordmark is the mark with the name, which takes the text color around it so it reads in both themes.
export function KumiWordmark({label, ...props}: LogoProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 522 160" {...readA11y(label)} {...props}>
      <path className="fill-brand-mark" fillRule="evenodd" d={markPath} transform="translate(-12 -16) scale(.15)" />
      <path fill="currentColor" d={namePath} transform="translate(188 30)" />
    </svg>
  );
}

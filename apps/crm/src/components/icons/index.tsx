import type { SVGProps } from 'react'

export type IconProps = SVGProps<SVGSVGElement>

export function Save({ saved, ...props }: IconProps & { saved?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-button-icon={saved ? 'saved' : 'save'} {...props}>
      {saved ? <>
        <circle cx="10" cy="10" r="7.75" fill="currentColor" fillOpacity=".12" />
        <path pathLength="1" d="m6.5 10 2.4 2.5 4.8-5" />
      </> : <>
        <path d="M4 2.5h9.5l4 4V16a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V4A1.5 1.5 0 0 1 4 2.5Z" />
        <path d="M6 17.5V12h8v5.5" fill="currentColor" fillOpacity=".16" />
        <path data-moving-part="" d="M6.5 2.5V7H12V2.5" fill="currentColor" fillOpacity=".24" />
      </>}
    </svg>
  )
}

export function LogOut(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-button-icon="exit" {...props}>
      <path d="M9 2.5H4A1.5 1.5 0 0 0 2.5 4v12A1.5 1.5 0 0 0 4 17.5h5" />
      <path data-moving-part="" d="M7.5 10h9m-3.75-3.75L16.5 10l-3.75 3.75" />
    </svg>
  )
}

export function ChevronRight(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M5.25 10.5L8.75 7L5.25 3.5" strokeWidth="1.16667" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Mail(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M2.375 5.54167L9.5 10.2917L16.625 5.54167M2.375 4.75H16.625V14.25H2.375V4.75Z" strokeWidth="1.50417" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Logo(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M6.66667 5.83333H11.6667M6.66667 9.16667H13.3333M3.33333 16.25V4.16667C3.33333 3.72464 3.50893 3.30072 3.82149 2.98816C4.13405 2.67559 4.55797 2.5 5 2.5H15V17.5H5C4.62151 17.512 4.25023 17.3947 3.94729 17.1675C3.64435 16.9403 3.42781 16.6167 3.33333 16.25Z" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronsUpDown(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M4.66667 10L8 13.3333L11.3333 10M4.66667 6L8 2.66667L11.3333 6" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Tag(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M5.9375 5.9375H5.94542M16.3083 10.6083L10.6083 16.3083C10.3124 16.5984 9.91444 16.7609 9.5 16.7609C9.08556 16.7609 8.68764 16.5984 8.39167 16.3083L2.375 10.2917V2.375H10.2917L16.3083 8.39167C16.5984 8.68764 16.7609 9.08556 16.7609 9.5C16.7609 9.91444 16.5984 10.3124 16.3083 10.6083Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Activity(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M17.4167 9.5H14.25L11.875 16.625L7.125 2.375L4.75 9.5H1.58333" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Settings(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M3.16667 16.625V11.0833M3.16667 7.91667V2.375M9.5 16.625V9.5M9.5 6.33333V2.375M15.8333 16.625V12.6667M15.8333 9.5V2.375M0.791666 11.0833H5.54167M7.125 6.33333H11.875M13.4583 12.6667H18.2083" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function More(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M3.33333 8H3.34M8 8H8.00667M12.6667 8H12.6733" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Check15(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M12.5 3.75L5.625 10.625L2.5 7.5" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Bolt(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M10.8333 1.66667L2.5 11.6667H10L9.16667 18.3333L17.5 8.33333H10L10.8333 1.66667Z" strokeWidth="1.58333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function CalendarClock(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M5.83333 2.5V5M14.1667 2.5V5M3.33333 7.5H16.6667M10 10.8333V13.3333L11.6667 14.1667M4.16667 4.16667H15.8333C16.0543 4.16667 16.2663 4.25446 16.4226 4.41074C16.5789 4.56703 16.6667 4.77899 16.6667 5V15.8333C16.6667 16.0543 16.5789 16.2663 16.4226 16.4226C16.2663 16.5789 16.0543 16.6667 15.8333 16.6667H4.16667C3.94565 16.6667 3.73369 16.5789 3.57741 16.4226C3.42113 16.2663 3.33333 16.0543 3.33333 15.8333V5C3.33333 4.77899 3.42113 4.56703 3.57741 4.41074C3.73369 4.25446 3.94565 4.16667 4.16667 4.16667Z" strokeWidth="1.58333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronDown(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M4.5 6.75L9 11.25L13.5 6.75" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Sparkles(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 2.25L10.425 6.075L14.25 7.5L10.425 8.925L9 12.75L7.575 8.925L3.75 7.5L7.575 6.075L9 2.25Z" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Home(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M3.16667 3.16667H8.70833V8.70833H3.16667V3.16667ZM10.2917 3.16667H15.8333V8.70833H10.2917V3.16667ZM3.16667 10.2917H8.70833V15.8333H3.16667V10.2917ZM10.2917 10.2917H15.8333V15.8333H10.2917V10.2917Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ArrowRight(props: IconProps) {
  return (
    <svg data-button-icon="forward" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M3.75 9H14.25M9.75 13.5L14.25 9L9.75 4.5" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Calendar(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M5.54167 2.375V4.75M13.4583 2.375V4.75M3.16667 7.125H15.8333M3.95833 3.95833H15.0417C15.2516 3.95833 15.453 4.04174 15.6015 4.19021C15.7499 4.33867 15.8333 4.54004 15.8333 4.75V15.0417C15.8333 15.2516 15.7499 15.453 15.6015 15.6015C15.453 15.7499 15.2516 15.8333 15.0417 15.8333H3.95833C3.74837 15.8333 3.54701 15.7499 3.39854 15.6015C3.25007 15.453 3.16667 15.2516 3.16667 15.0417V4.75C3.16667 4.54004 3.25007 4.33867 3.39854 4.19021C3.54701 4.04174 3.74837 3.95833 3.95833 3.95833Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Article(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M15.0417 6.33333L11.0833 2.375H5.54167C5.12174 2.375 4.71901 2.54181 4.42208 2.83875C4.12515 3.13568 3.95833 3.53841 3.95833 3.95833V15.0417C3.95833 15.4616 4.12515 15.8643 4.42208 16.1613C4.71901 16.4582 5.12174 16.625 5.54167 16.625H13.4583C13.8783 16.625 14.281 16.4582 14.5779 16.1613C14.8749 15.8643 15.0417 15.4616 15.0417 15.0417V6.33333ZM11.0833 2.375V6.33333H15.0417M7.125 10.2917H11.875M7.125 13.4583H10.2917" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Send(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M17.4167 1.58333L8.70833 10.2917M8.70833 10.2917L1.58333 7.125L17.4167 1.58333L11.875 17.4167L8.70833 10.2917Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Hash(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M3.16667 7.125H15.8333M3.16667 11.875H15.8333M7.91667 2.375L6.33333 16.625M12.6667 2.375L11.0833 16.625" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Users(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M12.6667 16.625V15.0417C12.6667 14.2018 12.333 13.3964 11.7392 12.8025C11.1453 12.2086 10.3399 11.875 9.5 11.875H4.75C3.91015 11.875 3.10469 12.2086 2.51083 12.8025C1.91696 13.3964 1.58333 14.2018 1.58333 15.0417V16.625M17.4167 16.625V15.0417C17.4214 14.336 17.1903 13.6489 16.76 13.0895C16.3298 12.5302 15.725 12.1306 15.0417 11.9542M12.6667 2.45417C13.3663 2.61361 13.991 3.00594 14.4385 3.56688C14.886 4.12782 15.1297 4.82411 15.1297 5.54167C15.1297 6.25923 14.886 6.95551 14.4385 7.51645C13.991 8.07739 13.3663 8.46972 12.6667 8.62917M7.125 8.70833C7.96485 8.70833 8.77031 8.3747 9.36417 7.78084C9.95804 7.18697 10.2917 6.38152 10.2917 5.54167C10.2917 4.70181 9.95804 3.89636 9.36417 3.30249C8.77031 2.70863 7.96485 2.375 7.125 2.375C6.28515 2.375 5.47969 2.70863 4.88583 3.30249C4.29196 3.89636 3.95833 4.70181 3.95833 5.54167C3.95833 6.38152 4.29196 7.18697 4.88583 7.78084C5.47969 8.3747 6.28515 8.70833 7.125 8.70833Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Globe(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M9.5 16.625C10.4357 16.625 11.3622 16.4407 12.2266 16.0826C13.0911 15.7246 13.8765 15.1998 14.5381 14.5381C15.1998 13.8765 15.7246 13.0911 16.0826 12.2266C16.4407 11.3622 16.625 10.4357 16.625 9.5M9.5 16.625C7.61033 16.625 5.79806 15.8743 4.46186 14.5381C3.12567 13.2019 2.375 11.3897 2.375 9.5M9.5 16.625C11.1753 14.6288 12.0937 12.1061 12.0937 9.5M9.5 16.625C7.82467 14.6288 6.90635 12.1061 6.90635 9.5M16.625 9.5C16.625 8.56433 16.4407 7.63783 16.0826 6.77338C15.7246 5.90894 15.1998 5.12348 14.5381 4.46186C13.8765 3.80025 13.0911 3.27542 12.2266 2.91736C11.3622 2.55929 10.4357 2.375 9.5 2.375M16.625 9.5H12.0937M9.5 2.375C7.61033 2.375 5.79806 3.12567 4.46186 4.46186C3.12567 5.79806 2.375 7.61033 2.375 9.5M9.5 2.375C11.1753 4.37121 12.0937 6.89393 12.0937 9.5M9.5 2.375C7.82467 4.37121 6.90635 6.89393 6.90635 9.5M2.375 9.5H6.90635M6.90635 9.5H12.0937" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Cpu(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M7.125 2.375V4.75M11.875 2.375V4.75M7.125 14.25V16.625M11.875 14.25V16.625M2.375 7.125H4.75M2.375 11.875H4.75M14.25 7.125H16.625M14.25 11.875H16.625M4.75 4.75H14.25V14.25H4.75V4.75ZM7.91667 7.91667H11.0833V11.0833H7.91667V7.91667Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Check13(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M10.8333 3.25L4.875 9.20833L2.16667 6.5" strokeWidth="1.40833" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Alert13(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 4.33333V7.04167M6.5 8.66667H6.50542M6.5 11.375C7.14019 11.375 7.77412 11.2489 8.36558 11.0039C8.95704 10.7589 9.49446 10.3998 9.94715 9.94715C10.3998 9.49446 10.7589 8.95704 11.0039 8.36558C11.2489 7.77412 11.375 7.14019 11.375 6.5C11.375 5.85981 11.2489 5.22588 11.0039 4.63442C10.7589 4.04296 10.3998 3.50554 9.94715 3.05285C9.49446 2.60017 8.95704 2.24108 8.36558 1.99609C7.77412 1.7511 7.14019 1.625 6.5 1.625C5.20707 1.625 3.96709 2.13861 3.05285 3.05285C2.13861 3.96709 1.625 5.20707 1.625 6.5C1.625 7.79293 2.13861 9.03291 3.05285 9.94715C3.96709 10.8614 5.20707 11.375 6.5 11.375Z" strokeWidth="1.3" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronDown14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M3.5 5.25L7 8.75L10.5 5.25" strokeWidth="1.16667" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Refresh(props: IconProps) {
  return (
    <svg data-button-icon="refresh" width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden="true" {...props}>
      <path d="M14.875 8.5C14.8715 9.77109 14.4881 11.0121 13.774 12.0637C13.0599 13.1152 12.0478 13.9293 10.8676 14.4014C9.68746 14.8735 8.39311 14.982 7.15081 14.7129C5.90851 14.4439 4.77499 13.8097 3.89583 12.8917L2.125 11.3333M5.66667 11.3333H2.125V14.875M2.125 8.5C2.12852 7.22891 2.51193 5.9879 3.226 4.93634C3.94007 3.88477 4.95218 3.07068 6.13236 2.59861C7.31254 2.12654 8.60689 2.01804 9.84919 2.28706C11.0915 2.55607 12.225 3.19032 13.1042 4.10833L14.875 5.66667M11.3333 5.66667H14.875V2.125" strokeWidth="1.41667" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function SendBold(props: IconProps) {
  return (
    <svg data-button-icon="send" width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M17.4167 1.58333L8.70833 10.2917M8.70833 10.2917L1.58333 7.125L17.4167 1.58333L11.875 17.4167L8.70833 10.2917Z" strokeWidth="1.58333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Image36(props: IconProps) {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true" {...props}>
      <path d="M6 24L13.5 16.5L19.5 22.5L24 18L30 24M22.5 13.5H22.515M6 6H30V30H6V6Z" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Image32(props: IconProps) {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props}>
      <path d="M5.33333 21.3333L12 14.6667L17.3333 20L21.3333 16L26.6667 21.3333M20 12H20.0133M5.33333 5.33333H26.6667V26.6667H5.33333V5.33333Z" strokeWidth="1.86667" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Copy(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M3.125 9.375H2.5V2.5H9.375V3.125M5.625 5.625H12.5V12.5H5.625V5.625Z" strokeWidth="1.1875" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Alert(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 6V9.75M9 12H9.0075M9 15.75C9.88642 15.75 10.7642 15.5754 11.5831 15.2362C12.4021 14.897 13.1462 14.3998 13.773 13.773C14.3998 13.1462 14.897 12.4021 15.2362 11.5831C15.5754 10.7642 15.75 9.88642 15.75 9C15.75 8.11358 15.5754 7.23583 15.2362 6.41689C14.897 5.59794 14.3998 4.85382 13.773 4.22703C13.1462 3.60023 12.4021 3.10303 11.5831 2.76381C10.7642 2.42459 9.88642 2.25 9 2.25C7.20979 2.25 5.4929 2.96116 4.22703 4.22703C2.96116 5.4929 2.25 7.20979 2.25 9C2.25 10.7902 2.96116 12.5071 4.22703 13.773C5.4929 15.0388 7.20979 15.75 9 15.75Z" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Check12(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M10 3L4.5 8.5L2 6" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Exclamation(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M6 3V7M6 9H6.005" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ScoreTrack(props: IconProps) {
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" fill="none" aria-hidden="true" {...props}>
      <path d="M49 26C49 38.7025 38.7025 49 26 49C13.2975 49 3 38.7025 3 26C3 13.2975 13.2975 3 26 3C38.7025 3 49 13.2975 49 26Z" strokeWidth="6" stroke="currentColor" />
    </svg>
  )
}

export function ScoreArc(props: IconProps) {
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" fill="none" aria-hidden="true" {...props}>
      <path d="M49 26.0003C49 31.2164 47.2269 36.2776 43.9717 40.3533C40.7166 44.4291 36.1727 47.2773 31.0857 48.4307C25.9987 49.5841 20.6707 48.974 15.9761 46.7007C11.2814 44.4274 7.49888 40.6259 5.24919 35.9198C2.9995 31.2138 2.41626 25.8828 3.59517 20.8017C4.77408 15.7206 7.64512 11.191 11.7372 7.95641C15.8292 4.72178 20.8993 2.97415 26.1153 3.00029C31.3313 3.02643 36.3836 4.8248 40.443 8.10029" strokeWidth="6" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Plus(props: IconProps) {
  return (
    <svg data-button-icon="add" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 3.75V14.25M3.75 9H14.25" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Filter(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M2 3.33333H14L9.33333 9V12.6667L6.66667 14V9L2 3.33333Z" strokeWidth="1.26667" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Search17(props: IconProps) {
  return (
    <svg data-button-icon="search" width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden="true" {...props}>
      <path d="M14.875 14.875L11.8292 11.8292M7.79167 13.4583C9.29456 13.4583 10.7359 12.8613 11.7986 11.7986C12.8613 10.7359 13.4583 9.29456 13.4583 7.79167C13.4583 6.28877 12.8613 4.84743 11.7986 3.78473C10.7359 2.72202 9.29456 2.125 7.79167 2.125C6.28877 2.125 4.84743 2.72202 3.78473 3.78473C2.72202 4.84743 2.125 6.28877 2.125 7.79167C2.125 9.29456 2.72202 10.7359 3.78473 11.7986C4.84743 12.8613 6.28877 13.4583 7.79167 13.4583Z" strokeWidth="1.41667" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function X13(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M9.75 3.25L3.25 9.75M3.25 3.25L9.75 9.75" strokeWidth="1.3" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Check12Bold(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M10 3L4.5 8.5L2 6" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function MinusShort(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M4.33333 6.5H8.66667" strokeWidth="1.3" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Clock13(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 3.79167V6.5L8.125 7.58333M6.5 11.375C7.14019 11.375 7.77412 11.2489 8.36558 11.0039C8.95704 10.7589 9.49446 10.3998 9.94715 9.94715C10.3998 9.49446 10.7589 8.95704 11.0039 8.36558C11.2489 7.77412 11.375 7.14019 11.375 6.5C11.375 5.85981 11.2489 5.22588 11.0039 4.63442C10.7589 4.04296 10.3998 3.50554 9.94715 3.05285C9.49446 2.60017 8.95704 2.24108 8.36558 1.99609C7.77412 1.7511 7.14019 1.625 6.5 1.625C5.20707 1.625 3.96709 2.13861 3.05285 3.05285C2.13861 3.96709 1.625 5.20707 1.625 6.5C1.625 7.79293 2.13861 9.03291 3.05285 9.94715C3.96709 10.8614 5.20707 11.375 6.5 11.375Z" strokeWidth="1.3" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronRight16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M6 12L10 8L6 4" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Check12Light(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M10 3L4.5 8.5L2 6" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronLeft(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M11.25 13.5L6.75 9L11.25 4.5" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronRight18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M6.75 13.5L11.25 9L6.75 4.5" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronDown16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M4 6L8 10L12 6" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Clock16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M8 4.66667V8L10 9.33333M8 14C8.78793 14 9.56815 13.8448 10.2961 13.5433C11.0241 13.2417 11.6855 12.7998 12.2426 12.2426C12.7998 11.6855 13.2417 11.0241 13.5433 10.2961C13.8448 9.56815 14 8.78793 14 8C14 7.21207 13.8448 6.43185 13.5433 5.7039C13.2417 4.97595 12.7998 4.31451 12.2426 3.75736C11.6855 3.20021 11.0241 2.75825 10.2961 2.45672C9.56815 2.15519 8.78793 2 8 2C6.4087 2 4.88258 2.63214 3.75736 3.75736C2.63214 4.88258 2 6.4087 2 8C2 9.5913 2.63214 11.1174 3.75736 12.2426C4.88258 13.3679 6.4087 14 8 14Z" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Edit(props: IconProps) {
  return (
    <svg data-button-icon="write" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M8 13.3333H14M11 2.33333C11.2652 2.06812 11.6249 1.91912 12 1.91912C12.3751 1.91912 12.7348 2.06812 13 2.33333C13.2652 2.59855 13.4142 2.95826 13.4142 3.33333C13.4142 3.70841 13.2652 4.06812 13 4.33333L4.66667 12.6667L2 13.3333L2.66667 10.6667L11 2.33333Z" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Check16(props: IconProps) {
  return (
    <svg data-button-icon="check" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M13.3333 4L6 11.3333L2.66667 8" strokeWidth="1.46667" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Clock12(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M6 3.5V6L7.5 7M6 10.5C6.59095 10.5 7.17611 10.3836 7.72208 10.1575C8.26804 9.93131 8.76412 9.59984 9.18198 9.18198C9.59984 8.76412 9.93131 8.26804 10.1575 7.72208C10.3836 7.17611 10.5 6.59095 10.5 6C10.5 5.40905 10.3836 4.82389 10.1575 4.27792C9.93131 3.73196 9.59984 3.23588 9.18198 2.81802C8.76412 2.40016 8.26804 2.06869 7.72208 1.84254C7.17611 1.6164 6.59095 1.5 6 1.5C4.80653 1.5 3.66193 1.97411 2.81802 2.81802C1.97411 3.66193 1.5 4.80653 1.5 6C1.5 7.19347 1.97411 8.33807 2.81802 9.18198C3.66193 10.0259 4.80653 10.5 6 10.5Z" strokeWidth="1.2" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Edit12(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M6 10H10.5M8.25 1.75C8.44891 1.55109 8.7187 1.43934 9 1.43934C9.2813 1.43934 9.55109 1.55109 9.75 1.75C9.94891 1.94891 10.0607 2.2187 10.0607 2.5C10.0607 2.7813 9.94891 3.05109 9.75 3.25L3.5 9.5L1.5 10L2 8L8.25 1.75Z" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Clock(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 3.79167V6.5L8.125 7.58333M6.5 11.375C7.14019 11.375 7.77412 11.2489 8.36558 11.0039C8.95704 10.7589 9.49446 10.3998 9.94715 9.94715C10.3998 9.49446 10.7589 8.95704 11.0039 8.36558C11.2489 7.77412 11.375 7.14019 11.375 6.5C11.375 5.85981 11.2489 5.22588 11.0039 4.63442C10.7589 4.04296 10.3998 3.50554 9.94715 3.05285C9.49446 2.60017 8.95704 2.24108 8.36558 1.99609C7.77412 1.7511 7.14019 1.625 6.5 1.625C5.20707 1.625 3.96709 2.13861 3.05285 3.05285C2.13861 3.96709 1.625 5.20707 1.625 6.5C1.625 7.79293 2.13861 9.03291 3.05285 9.94715C3.96709 10.8614 5.20707 11.375 6.5 11.375Z" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Check(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M10.8333 3.25L4.875 9.20833L2.16667 6.5" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Key(props: IconProps) {
  return (
    <svg data-button-icon="key" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M10.4167 9.58333L3.33333 16.6667M5.83333 14.1667L7.5 15.8333M4.16667 15.8333L5.83333 17.5M12.5 5.83333C13.163 5.83333 13.7989 6.09673 14.2678 6.56557C14.7366 7.03441 15 7.67029 15 8.33333C15 8.99637 14.7366 9.63226 14.2678 10.1011C13.7989 10.5699 13.163 10.8333 12.5 10.8333C11.837 10.8333 11.2011 10.5699 10.7322 10.1011C10.2634 9.63226 10 8.99637 10 8.33333C10 7.67029 10.2634 7.03441 10.7322 6.56557C11.2011 6.09673 11.837 5.83333 12.5 5.83333Z" strokeWidth="1.58333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function CheckBold(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M10.8333 3.25L4.875 9.20833L2.16667 6.5" strokeWidth="1.73333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ArticlePlus(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <path d="M17.4167 7.33333L12.8333 2.75H6.41667C5.93044 2.75 5.46412 2.94315 5.1203 3.28697C4.77649 3.63079 4.58333 4.0971 4.58333 4.58333V17.4167C4.58333 17.9029 4.77649 18.3692 5.1203 18.713C5.46412 19.0568 5.93044 19.25 6.41667 19.25H15.5833C16.0696 19.25 16.5359 19.0568 16.8797 18.713C17.2235 18.3692 17.4167 17.9029 17.4167 17.4167V7.33333ZM12.8333 2.75V7.33333H17.4167M11 10.0833V12.8333M11 12.8333V15.5833M11 12.8333H8.25M11 12.8333H13.75" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Filter22(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <path d="M2.75 4.58333H19.25L12.8333 12.375V17.4167L9.16667 19.25V12.375L2.75 4.58333Z" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Alert22(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <path d="M11 7.33333V11.9167M11 14.6667H11.0092M11 19.25C12.0834 19.25 13.1562 19.0366 14.1571 18.622C15.1581 18.2074 16.0675 17.5997 16.8336 16.8336C17.5997 16.0675 18.2074 15.1581 18.622 14.1571C19.0366 13.1562 19.25 12.0834 19.25 11C19.25 9.91659 19.0366 8.8438 18.622 7.84286C18.2074 6.84193 17.5997 5.93245 16.8336 5.16637C16.0675 4.40029 15.1581 3.79259 14.1571 3.37799C13.1562 2.96339 12.0834 2.75 11 2.75C8.81196 2.75 6.71354 3.61919 5.16637 5.16637C3.61919 6.71354 2.75 8.81196 2.75 11C2.75 13.188 3.61919 15.2865 5.16637 16.8336C6.71354 18.3808 8.81196 19.25 11 19.25Z" strokeWidth="1.65" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function User(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M12 15.75V14.25C12 13.4544 11.6839 12.6913 11.1213 12.1287C10.5587 11.5661 9.79565 11.25 9 11.25H4.5C3.70435 11.25 2.94129 11.5661 2.37868 12.1287C1.81607 12.6913 1.5 13.4544 1.5 14.25V15.75M6.75 8.25C7.54565 8.25 8.30871 7.93393 8.87132 7.37132C9.43393 6.80871 9.75 6.04565 9.75 5.25C9.75 4.45435 9.43393 3.69129 8.87132 3.12868C8.30871 2.56607 7.54565 2.25 6.75 2.25C5.95435 2.25 5.19129 2.56607 4.62868 3.12868C4.06607 3.69129 3.75 4.45435 3.75 5.25C3.75 6.04565 4.06607 6.80871 4.62868 7.37132C5.19129 7.93393 5.95435 8.25 6.75 8.25Z" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Check16Bold(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M13.3333 4L6 11.3333L2.66667 8" strokeWidth="1.73333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function AlertCircle(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 4.33333V7.04167M6.5 8.66667H6.50542M6.5 11.375C7.14019 11.375 7.77412 11.2489 8.36558 11.0039C8.95704 10.7589 9.49446 10.3998 9.94715 9.94715C10.3998 9.49446 10.7589 8.95704 11.0039 8.36558C11.2489 7.77412 11.375 7.14019 11.375 6.5C11.375 5.85981 11.2489 5.22588 11.0039 4.63442C10.7589 4.04296 10.3998 3.50554 9.94715 3.05285C9.49446 2.60017 8.95704 2.24108 8.36558 1.99609C7.77412 1.7511 7.14019 1.625 6.5 1.625C5.20707 1.625 3.96709 2.13861 3.05285 3.05285C2.13861 3.96709 1.625 5.20707 1.625 6.5C1.625 7.79293 2.13861 9.03291 3.05285 9.94715C3.96709 10.8614 5.20707 11.375 6.5 11.375Z" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Minus(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M3.79167 6.5H9.20833" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Warning(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 4.875V7.04167M6.5 9.20833H6.50542M5.57917 2.1125L0.975 9.75C0.880619 9.91342 0.830564 10.0987 0.82979 10.2874C0.829017 10.4761 0.877552 10.6617 0.97059 10.8259C1.06363 10.9901 1.19794 11.1271 1.36023 11.2234C1.52251 11.3197 1.70714 11.372 1.89583 11.375H11.1042C11.2929 11.372 11.4775 11.3197 11.6398 11.2234C11.8021 11.1271 11.9364 10.9901 12.0294 10.8259C12.1224 10.6617 12.171 10.4761 12.1702 10.2874C12.1694 10.0987 12.1194 9.91342 12.025 9.75L7.42083 2.1125C7.32368 1.95573 7.1881 1.82636 7.02696 1.73665C6.86582 1.64693 6.68443 1.59985 6.5 1.59985C6.31557 1.59985 6.13418 1.64693 5.97304 1.73665C5.8119 1.82636 5.67632 1.95573 5.57917 2.1125Z" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Check11(props: IconProps) {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true" {...props}>
      <path d="M9.16667 2.75L4.125 7.79167L1.83333 5.5" strokeWidth="1.55833" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Exclamation11(props: IconProps) {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true" {...props}>
      <path d="M5.5 2.75V6.41667M5.5 8.25H5.50458" strokeWidth="1.55833" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Spinner13(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M11.375 6.5C11.3697 7.52886 11.039 8.52966 10.4302 9.35913C9.82146 10.1886 8.96589 10.8042 7.98597 11.1178C7.00605 11.4314 5.95203 11.4269 4.97481 11.105C3.99759 10.7831 3.14727 10.1603 2.54558 9.32567C1.94389 8.49107 1.62169 7.4875 1.62509 6.45863C1.6285 5.42975 1.95734 4.42834 2.56454 3.59774C3.17174 2.76714 4.02616 2.14995 5.00549 1.83451C5.98482 1.51908 7.03885 1.52159 8.01667 1.84167" strokeWidth="1.3" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Copy14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M2.91667 8.75H2.33333V2.33333H8.75V2.91667M5.25 5.25H11.6667V11.6667H5.25V5.25Z" strokeWidth="1.16667" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Alert16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M8 5.33333V8.66667M8 10.6667H8.00667M8 14C8.78793 14 9.56815 13.8448 10.2961 13.5433C11.0241 13.2417 11.6855 12.7998 12.2426 12.2426C12.7998 11.6855 13.2417 11.0241 13.5433 10.2961C13.8448 9.56815 14 8.78793 14 8C14 7.21207 13.8448 6.43185 13.5433 5.7039C13.2417 4.97595 12.7998 4.31451 12.2426 3.75736C11.6855 3.20021 11.0241 2.75825 10.2961 2.45672C9.56815 2.15519 8.78793 2 8 2C6.4087 2 4.88258 2.63214 3.75736 3.75736C2.63214 4.88258 2 6.4087 2 8C2 9.5913 2.63214 11.1174 3.75736 12.2426C4.88258 13.3679 6.4087 14 8 14Z" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Plan(props: IconProps) {
  return (
    <svg width="19" height="19" viewBox="0 0 19 19" fill="none" aria-hidden="true" {...props}>
      <path d="M2.375 5.54167H16.625M16.625 5.54167L14.25 2.375H4.75L2.375 5.54167V15.0417H16.625V5.54167ZM12.6667 10.2917H14.25" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Plus16(props: IconProps) {
  return (
    <svg data-button-icon="add" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M8 3.33333V12.6667M3.33333 8H12.6667" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function X(props: IconProps) {
  return (
    <svg data-button-icon="close" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M13.5 4.5L4.5 13.5M4.5 4.5L13.5 13.5" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Bell(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M10.275 15.75C10.1405 15.9671 9.95276 16.1462 9.72964 16.2704C9.50651 16.3946 9.25537 16.4598 9 16.4598C8.74463 16.4598 8.49349 16.3946 8.27036 16.2704C8.04724 16.1462 7.85953 15.9671 7.725 15.75M13.5 6C13.5 4.80653 13.0259 3.66193 12.182 2.81802C11.3381 1.97411 10.1935 1.5 9 1.5C7.80653 1.5 6.66193 1.97411 5.81802 2.81802C4.97411 3.66193 4.5 4.80653 4.5 6C4.5 11.25 2.25 12.75 2.25 12.75H15.75C15.75 12.75 13.5 11.25 13.5 6Z" strokeWidth="1.35" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Warning16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M8 6V8.66667M8 11.3333H8.00667M6.86667 2.6L1.2 12C1.08384 12.2011 1.02223 12.4291 1.02128 12.6614C1.02033 12.8936 1.08006 13.1221 1.19457 13.3242C1.30908 13.5263 1.47439 13.6949 1.67413 13.8135C1.87386 13.932 2.1011 13.9963 2.33333 14H13.6667C13.8989 13.9963 14.1261 13.932 14.3259 13.8135C14.5256 13.6949 14.6909 13.5263 14.8054 13.3242C14.9199 13.1221 14.9797 12.8936 14.9787 12.6614C14.9778 12.4291 14.9162 12.2011 14.8 12L9.13333 2.6C9.01376 2.40705 8.8469 2.24783 8.64857 2.13741C8.45023 2.027 8.227 1.96904 8 1.96904C7.773 1.96904 7.54977 2.027 7.35143 2.13741C7.1531 2.24783 6.98624 2.40705 6.86667 2.6Z" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ArrowUpRight(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M4.66667 11.3333L11.3333 4.66667M11.3333 11.3333V4.66667H4.66667" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ClockLight(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 3.79167V6.5L8.125 7.58333M6.5 11.375C7.14019 11.375 7.77412 11.2489 8.36558 11.0039C8.95704 10.7589 9.49446 10.3998 9.94715 9.94715C10.3998 9.49446 10.7589 8.95704 11.0039 8.36558C11.2489 7.77412 11.375 7.14019 11.375 6.5C11.375 5.85981 11.2489 5.22588 11.0039 4.63442C10.7589 4.04296 10.3998 3.50554 9.94715 3.05285C9.49446 2.60017 8.95704 2.24108 8.36558 1.99609C7.77412 1.7511 7.14019 1.625 6.5 1.625C5.20707 1.625 3.96709 2.13861 3.05285 3.05285C2.13861 3.96709 1.625 5.20707 1.625 6.5C1.625 7.79293 2.13861 9.03291 3.05285 9.94715C3.96709 10.8614 5.20707 11.375 6.5 11.375Z" strokeWidth="1.19167" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Clock15(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M7.5 4.375V7.5L9.375 8.75M7.5 13.125C8.23869 13.125 8.97014 12.9795 9.65259 12.6968C10.3351 12.4141 10.9551 11.9998 11.4775 11.4775C11.9998 10.9551 12.4141 10.3351 12.6968 9.65259C12.9795 8.97014 13.125 8.23869 13.125 7.5C13.125 6.76131 12.9795 6.02986 12.6968 5.34741C12.4141 4.66495 11.9998 4.04485 11.4775 3.52252C10.9551 3.00019 10.3351 2.58586 9.65259 2.30318C8.97014 2.02049 8.23869 1.875 7.5 1.875C6.00816 1.875 4.57742 2.46763 3.52252 3.52252C2.46763 4.57742 1.875 6.00816 1.875 7.5C1.875 8.99184 2.46763 10.4226 3.52252 11.4775C4.57742 12.5324 6.00816 13.125 7.5 13.125Z" strokeWidth="1.25" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function MoreBold(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M3.33333 8H3.34M8 8H8.00667M12.6667 8H12.6733" strokeWidth="2" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function WarningOutline(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M8 6V8.66667M8 11.3333H8.00667M6.86667 2.6L1.2 12C1.08384 12.2011 1.02223 12.4291 1.02128 12.6614C1.02033 12.8936 1.08006 13.1221 1.19457 13.3242C1.30908 13.5263 1.47439 13.6949 1.67413 13.8135C1.87386 13.932 2.1011 13.9963 2.33333 14H13.6667C13.8989 13.9963 14.1261 13.932 14.3259 13.8135C14.5256 13.6949 14.6909 13.5263 14.8054 13.3242C14.9199 13.1221 14.9797 12.8936 14.9787 12.6614C14.9778 12.4291 14.9162 12.2011 14.8 12L9.13333 2.6C9.01376 2.40705 8.8469 2.24783 8.64857 2.13741C8.45023 2.027 8.227 1.96904 8 1.96904C7.773 1.96904 7.54977 2.027 7.35143 2.13741C7.1531 2.24783 6.98624 2.40705 6.86667 2.6Z" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Logo18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M6 5.25H10.5M6 8.25H12M3 14.625V3.75C3 3.35218 3.15804 2.97064 3.43934 2.68934C3.72064 2.40804 4.10218 2.25 4.5 2.25H13.5V15.75H4.5C4.15936 15.7608 3.82521 15.6552 3.55256 15.4507C3.27992 15.2463 3.08503 14.955 3 14.625Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Logo22(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <path d="M7.33333 6.41667H12.8333M7.33333 10.0833H14.6667M3.66667 17.875V4.58333C3.66667 4.0971 3.85982 3.63079 4.20364 3.28697C4.54745 2.94315 5.01377 2.75 5.5 2.75H16.5V19.25H5.5C5.08366 19.2632 4.67526 19.1342 4.34202 18.8842C4.00879 18.6343 3.77059 18.2784 3.66667 17.875Z" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function PlusLight(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 3.75V14.25M3.75 9H14.25" strokeWidth="1.425" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Lock(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M4.66667 6.41667V4.08333C4.66667 3.4645 4.9125 2.871 5.35008 2.43342C5.78767 1.99583 6.38116 1.75 7 1.75C7.61884 1.75 8.21233 1.99583 8.64992 2.43342C9.0875 2.871 9.33333 3.4645 9.33333 4.08333V6.41667M2.91667 6.41667H11.0833V12.25H2.91667V6.41667Z" strokeWidth="1.16667" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Plan20(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M2.5 5.83333H17.5M17.5 5.83333L15 2.5H5L2.5 5.83333V15.8333H17.5V5.83333ZM13.3333 10.8333H15" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function KeyLight(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M10.4167 9.58333L3.33333 16.6667M5.83333 14.1667L7.5 15.8333M4.16667 15.8333L5.83333 17.5M12.5 5.83333C13.163 5.83333 13.7989 6.09673 14.2678 6.56557C14.7366 7.03441 15 7.67029 15 8.33333C15 8.99637 14.7366 9.63226 14.2678 10.1011C13.7989 10.5699 13.163 10.8333 12.5 10.8333C11.837 10.8333 11.2011 10.5699 10.7322 10.1011C10.2634 9.63226 10 8.99637 10 8.33333C10 7.67029 10.2634 7.03441 10.7322 6.56557C11.2011 6.09673 11.837 5.83333 12.5 5.83333Z" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Plus20(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M10 4.16667V15.8333M4.16667 10H15.8333" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Spinner(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M14 8C13.9934 9.26629 13.5864 10.498 12.8372 11.5189C12.088 12.5398 11.0349 13.2975 9.82888 13.6834C8.62283 14.0694 7.32558 14.0639 6.12284 13.6677C4.92011 13.2715 3.87356 12.5049 3.13302 11.4777C2.39248 10.4505 1.99592 9.21538 2.00011 7.94908C2.0043 6.68277 2.40903 5.45026 3.15635 4.42799C3.90368 3.40571 4.95527 2.64609 6.16061 2.25786C7.36594 1.86964 8.66319 1.87272 9.86667 2.26667" strokeWidth="1.46667" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function More18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M3.75 9H3.7575M9 9H9.0075M14.25 9H14.2575" strokeWidth="2.25" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Search(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M15.75 15.75L12.525 12.525M8.25 14.25C9.8413 14.25 11.3674 13.6179 12.4926 12.4926C13.6179 11.3674 14.25 9.8413 14.25 8.25C14.25 6.6587 13.6179 5.13258 12.4926 4.00736C11.3674 2.88214 9.8413 2.25 8.25 2.25C6.6587 2.25 5.13258 2.88214 4.00736 4.00736C2.88214 5.13258 2.25 6.6587 2.25 8.25C2.25 9.8413 2.88214 11.3674 4.00736 12.4926C5.13258 13.6179 6.6587 14.25 8.25 14.25Z" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Eye(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M1.5 9C1.5 9 4.2 3.75 9 3.75C13.8 3.75 16.5 9 16.5 9C16.5 9 13.8 14.25 9 14.25C4.2 14.25 1.5 9 1.5 9ZM9 11.25C9.59674 11.25 10.169 11.0129 10.591 10.591C11.0129 10.169 11.25 9.59674 11.25 9C11.25 8.40326 11.0129 7.83097 10.591 7.40901C10.169 6.98705 9.59674 6.75 9 6.75C8.40326 6.75 7.83097 6.98705 7.40901 7.40901C6.98705 7.83097 6.75 8.40326 6.75 9C6.75 9.59674 6.98705 10.169 7.40901 10.591C7.83097 11.0129 8.40326 11.25 9 11.25Z" strokeWidth="1.425" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function MinusLong(props: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" {...props}>
      <path d="M3.25 6.5H9.75" strokeWidth="1.73333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronDown12(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M3 4.5L6 7.5L9 4.5" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function TrendDown(props: IconProps) {
  return (
    <svg width="72" height="22" viewBox="0 0 72 22" fill="none" aria-hidden="true" {...props}>
      <path d="M2 7L14 8L26 10L38 9L50 12L62 13L70 14" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Warning17(props: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden="true" {...props}>
      <path d="M8.5 6.375V9.20833M8.5 12.0417H8.50708M7.29583 2.7625L1.275 12.75C1.15158 12.9637 1.08612 13.2059 1.08511 13.4527C1.0841 13.6995 1.14757 13.9422 1.26923 14.1569C1.3909 14.3717 1.56654 14.5508 1.77876 14.6768C1.99098 14.8027 2.23242 14.8711 2.47917 14.875H14.5208C14.7676 14.8711 15.009 14.8027 15.2212 14.6768C15.4335 14.5508 15.6091 14.3717 15.7308 14.1569C15.8524 13.9422 15.9159 13.6995 15.9149 13.4527C15.9139 13.2059 15.8484 12.9637 15.725 12.75L9.70417 2.7625C9.57711 2.55749 9.39983 2.38832 9.1891 2.271C8.97837 2.15368 8.74118 2.09211 8.5 2.09211C8.25882 2.09211 8.02163 2.15368 7.8109 2.271C7.60017 2.38832 7.42288 2.55749 7.29583 2.7625Z" strokeWidth="1.41667" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function SparklesBold(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 2.25L10.425 6.075L14.25 7.5L10.425 8.925L9 12.75L7.575 8.925L3.75 7.5L7.575 6.075L9 2.25Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function TrendFlat(props: IconProps) {
  return (
    <svg width="72" height="22" viewBox="0 0 72 22" fill="none" aria-hidden="true" {...props}>
      <path d="M2 11L14 12L26 10L38 12L50 11L62 10L70 11" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function TrendUp(props: IconProps) {
  return (
    <svg width="72" height="22" viewBox="0 0 72 22" fill="none" aria-hidden="true" {...props}>
      <path d="M2 18L14 17L26 14L38 13L50 9L62 8L70 4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function TrendUpSlight(props: IconProps) {
  return (
    <svg width="72" height="22" viewBox="0 0 72 22" fill="none" aria-hidden="true" {...props}>
      <path d="M2 16L14 14L26 15L38 10L50 11L62 7L70 6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Monitor(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <path d="M1.83333 17.4167H20.1667M8.25 17.4167L9.16667 13.75M13.75 17.4167L12.8333 13.75M3.66667 4.58333H18.3333V13.75H3.66667V4.58333Z" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ChevronLeft16(props: IconProps) {
  return (
    <svg data-button-icon="back" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M10 12L6 8L10 4" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Mail26(props: IconProps) {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true" {...props}>
      <path d="M3.25 7.58333L13 14.0833L22.75 7.58333M3.25 6.5H22.75V19.5H3.25V6.5Z" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Clock14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M7 4.08333V7L8.75 8.16667M7 12.25C7.68944 12.25 8.37213 12.1142 9.00909 11.8504C9.64605 11.5865 10.2248 11.1998 10.7123 10.7123C11.1998 10.2248 11.5865 9.64605 11.8504 9.00909C12.1142 8.37213 12.25 7.68944 12.25 7C12.25 6.31056 12.1142 5.62787 11.8504 4.99091C11.5865 4.35395 11.1998 3.7752 10.7123 3.28769C10.2248 2.80018 9.64605 2.41347 9.00909 2.14963C8.37213 1.8858 7.68944 1.75 7 1.75C5.60761 1.75 4.27226 2.30312 3.28769 3.28769C2.30312 4.27226 1.75 5.60761 1.75 7C1.75 8.39239 2.30312 9.72774 3.28769 10.7123C4.27226 11.6969 5.60761 12.25 7 12.25Z" strokeWidth="1.28333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Calculator(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M6 6H12M6 9H7.5M10.5 9H12M6 12H7.5M10.5 12H12M3 3H15V15H3V3Z" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Laptop(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M1.5 14.25H16.5M3 3.75H15V11.25H3V3.75Z" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Phone(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M8.25 13.5H9.75M5.25 2.25H12.75C12.9489 2.25 13.1397 2.32902 13.2803 2.46967C13.421 2.61032 13.5 2.80109 13.5 3V15C13.5 15.1989 13.421 15.3897 13.2803 15.5303C13.1397 15.671 12.9489 15.75 12.75 15.75H5.25C5.05109 15.75 4.86032 15.671 4.71967 15.5303C4.57902 15.3897 4.5 15.1989 4.5 15V3C4.5 2.80109 4.57902 2.61032 4.71967 2.46967C4.86032 2.32902 5.05109 2.25 5.25 2.25Z" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Check20(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M16.6667 5L7.5 14.1667L3.33333 10" strokeWidth="1.83333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Globe26(props: IconProps) {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true" {...props}>
      <path d="M13 22.75C14.2804 22.75 15.5482 22.4978 16.7312 22.0078C17.9141 21.5178 18.9889 20.7997 19.8943 19.8943C20.7997 18.9889 21.5178 17.9141 22.0078 16.7312C22.4978 15.5482 22.75 14.2804 22.75 13M13 22.75C10.4141 22.75 7.93419 21.7228 6.10571 19.8943C4.27723 18.0658 3.25 15.5859 3.25 13M13 22.75C15.2926 20.0183 16.5492 16.5662 16.5492 13M13 22.75C10.7074 20.0183 9.45079 16.5662 9.45079 13M22.75 13C22.75 11.7196 22.4978 10.4518 22.0078 9.26884C21.5178 8.08591 20.7997 7.01108 19.8943 6.10571C18.9889 5.20034 17.9141 4.48216 16.7312 3.99217C15.5482 3.50219 14.2804 3.25 13 3.25M22.75 13H16.5492M13 3.25C10.4141 3.25 7.93419 4.27723 6.10571 6.10571C4.27723 7.93419 3.25 10.4141 3.25 13M13 3.25C15.2926 5.98166 16.5492 9.4338 16.5492 13M13 3.25C10.7074 5.98166 9.45079 9.4338 9.45079 13M3.25 13H9.45079M9.45079 13H16.5492" strokeWidth="1.84167" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

// Modal tạo bài: lấy từ khung "Modal tạo bài · thành phần" trong Figma.
export function Sparkles20(props: IconProps) {
  return (
    <svg data-button-icon="generate" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M10 2.5L11.5833 6.75L15.8333 8.33333L11.5833 9.91667L10 14.1667L8.41667 9.91667L4.16667 8.33333L8.41667 6.75L10 2.5ZM15.8333 12.5L16.5 14.3333L18.3333 15L16.5 15.6667L15.8333 17.5L15.1667 15.6667L13.3333 15L15.1667 14.3333L15.8333 12.5Z" strokeWidth="1.58333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Minimize18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M3.75 13.5H14.25" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Minimize16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M3.33333 12H12.6667" strokeWidth="1.33333" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Coin18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M7.125 7.125C7.125 6.075 7.95 5.625 9 5.625M9 5.625C10.05 5.625 10.875 6.15 10.875 7.05C10.875 8.925 7.125 8.325 7.125 10.275C7.125 11.175 7.95 11.625 9 11.625C10.05 11.625 10.875 11.175 10.875 10.125M9 5.625V4.5M9 12.375V13.5M9 2.25C8.11358 2.25 7.23583 2.42459 6.41689 2.76381C5.59794 3.10303 4.85382 3.60023 4.22703 4.22703C3.60023 4.85382 3.10303 5.59794 2.76381 6.41689C2.42459 7.23583 2.25 8.11358 2.25 9C2.25 9.88642 2.42459 10.7642 2.76381 11.5831C3.10303 12.4021 3.60023 13.1462 4.22703 13.773C4.85382 14.3998 5.59794 14.897 6.41689 15.2362C7.23583 15.5754 8.11358 15.75 9 15.75C10.7902 15.75 12.5071 15.0388 13.773 13.773C15.0388 12.5071 15.75 10.7902 15.75 9C15.75 7.20979 15.0388 5.4929 13.773 4.22703C12.5071 2.96116 10.7902 2.25 9 2.25Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function AlertCircle20(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path d="M10 6.66667V10.8333M10 13.3333H10.0083M10 17.5C10.9849 17.5 11.9602 17.306 12.8701 16.9291C13.7801 16.5522 14.6069 15.9997 15.3033 15.3033C15.9997 14.6069 16.5522 13.7801 16.9291 12.8701C17.306 11.9602 17.5 10.9849 17.5 10C17.5 9.01509 17.306 8.03982 16.9291 7.12987C16.5522 6.21993 15.9997 5.39314 15.3033 4.6967C14.6069 4.00026 13.7801 3.44781 12.8701 3.0709C11.9602 2.69399 10.9849 2.5 10 2.5C8.01088 2.5 6.10322 3.29018 4.6967 4.6967C3.29018 6.10322 2.5 8.01088 2.5 10C2.5 11.9891 3.29018 13.8968 4.6967 15.3033C6.10322 16.7098 8.01088 17.5 10 17.5Z" strokeWidth="1.58333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Refresh16(props: IconProps) {
  return (
    <svg data-button-icon="refresh" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M2 8C2.00331 6.80368 2.36417 5.63567 3.03623 4.64596C3.7083 3.65626 4.66088 2.89005 5.77163 2.44575C6.88239 2.00145 8.10061 1.89933 9.26983 2.15253C10.439 2.40572 11.5059 3.00265 12.3333 3.86667L14 5.33333M10.6667 5.33333H14V2M14 8C13.9967 9.19632 13.6358 10.3643 12.9638 11.354C12.2917 12.3437 11.3391 13.1099 10.2284 13.5543C9.11761 13.9986 7.89939 14.1007 6.73017 13.8475C5.56095 13.5943 4.49411 12.9973 3.66667 12.1333L2 10.6667M5.33333 10.6667H2V14" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Warning30(props: IconProps) {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true" {...props}>
      <path d="M15 11.25V16.25M15 21.25H15.0125M12.875 4.875L2.25 22.5C2.0322 22.8771 1.91669 23.3046 1.9149 23.7401C1.91312 24.1756 2.02512 24.604 2.23982 24.9829C2.45453 25.3617 2.76448 25.678 3.13899 25.9002C3.51349 26.1225 3.93956 26.2431 4.375 26.25H25.625C26.0604 26.2431 26.4865 26.1225 26.861 25.9002C27.2355 25.678 27.5455 25.3617 27.7602 24.9829C27.9749 24.604 28.0869 24.1756 28.0851 23.7401C28.0833 23.3046 27.9678 22.8771 27.75 22.5L17.125 4.875C16.9008 4.51322 16.5879 4.21468 16.2161 4.00765C15.8442 3.80062 15.4256 3.69196 15 3.69196C14.5744 3.69196 14.1558 3.80062 13.7839 4.00765C13.4121 4.21468 13.0992 4.51322 12.875 4.875Z" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Spinner22(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <circle cx="11" cy="11" r="10" strokeWidth="2" stroke="#D6E0F8" />
      <path d="M3.92786 3.92786C5.80314 2.05315 8.34622 1 10.9979 1C13.6495 1 16.1926 2.05315 18.0679 3.92786" strokeWidth="2" stroke="currentColor" />
    </svg>
  )
}
export function Search15(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M13.125 13.125L10.4375 10.4375M6.875 1.875C5.54892 1.875 4.27715 2.40178 3.33947 3.33947C2.40178 4.27715 1.875 5.54892 1.875 6.875C1.875 8.20108 2.40178 9.47285 3.33947 10.4105C4.27715 11.3482 5.54892 11.875 6.875 11.875C8.20108 11.875 9.47285 11.3482 10.4105 10.4105C11.3482 9.47285 11.875 8.20108 11.875 6.875C11.875 5.54892 11.3482 4.27715 10.4105 3.33947C9.47285 2.40178 8.20108 1.875 6.875 1.875Z" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}
export function Stop16(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M10.3333 4H5.66667C4.74619 4 4 4.74619 4 5.66667V10.3333C4 11.2538 4.74619 12 5.66667 12H10.3333C11.2538 12 12 11.2538 12 10.3333V5.66667C12 4.74619 11.2538 4 10.3333 4Z" fill="currentColor" />
    </svg>
  )
}
export function Hourglass15(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M3.75 1.875H11.25M3.75 13.125H11.25M4.375 1.875C4.375 5 10.625 5 10.625 7.5C10.625 10 4.375 10 4.375 13.125M10.625 1.875C10.625 5 4.375 5 4.375 7.5C4.375 10 10.625 10 10.625 13.125" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}
export function Coin15(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M5.625 5.9375C5.625 5.1875 6.4375 4.6875 7.5 4.6875M7.5 4.6875C8.5625 4.6875 9.375 5.1875 9.375 5.9375C9.375 7.5625 5.625 6.875 5.625 8.6875C5.625 9.4375 6.4375 9.9375 7.5 9.9375C8.5625 9.9375 9.375 9.4375 9.375 8.6875M7.5 4.6875V3.625M7.5 10V11.0625M7.5 13.125C8.23869 13.125 8.97014 12.9795 9.65259 12.6968C10.3351 12.4141 10.9551 11.9998 11.4775 11.4775C11.9998 10.9551 12.4141 10.3351 12.6968 9.65259C12.9795 8.97014 13.125 8.23869 13.125 7.5C13.125 6.76131 12.9795 6.02986 12.6968 5.34741C12.4141 4.66495 11.9998 4.04485 11.4775 3.52252C10.9551 3.00019 10.3351 2.58586 9.65259 2.30318C8.97014 2.02049 8.23869 1.875 7.5 1.875C6.00816 1.875 4.57742 2.46763 3.52252 3.52252C2.46763 4.57742 1.875 6.00816 1.875 7.5C1.875 8.99184 2.46763 10.4226 3.52252 11.4775C4.57742 12.5324 6.00816 13.125 7.5 13.125Z" strokeWidth="1.25" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}
export function Check10(props: IconProps) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true" {...props}>
      <path d="M8.33333 2.5L3.75 7.08333L1.66667 5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}
export function Check14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M11.6667 3.5L5.25 9.91667L2.33333 7" strokeWidth="1.63333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}
/** Vòng chạy 14px: một phần tư đậm trên nền nhạt. */
export function Ring14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 13.9894 13.9894" fill="none" aria-hidden="true" {...props}>
      <circle cx="6.9947" cy="6.9947" r="5.9947" strokeWidth="2" stroke="#D6E0F8" />
      <path d="M2.75472 2.75472C3.87972 1.63112 5.40471 1 6.99472 1C8.58473 1 10.1097 1.63112 11.2347 2.75472" strokeWidth="2" stroke="currentColor" />
    </svg>
  )
}
export function Lock14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M4.95833 6.41667V4.375C4.95833 3.83352 5.17344 3.31421 5.55632 2.93132C5.93921 2.54844 6.45852 2.33333 7 2.33333C7.54148 2.33333 8.06079 2.54844 8.44368 2.93132C8.82656 3.31421 9.04167 3.83352 9.04167 4.375V6.41667M3.5 6.41667H10.5V12.25H3.5V6.41667Z" strokeWidth="1.16667" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}
export function Info18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 8.25V12M9 6H9.0075M9 15.75C9.88642 15.75 10.7642 15.5754 11.5831 15.2362C12.4021 14.897 13.1462 14.3998 13.773 13.773C14.3998 13.1462 14.897 12.4021 15.2362 11.5831C15.5754 10.7642 15.75 9.88642 15.75 9C15.75 8.11358 15.5754 7.23583 15.2362 6.41689C14.897 5.59794 14.3998 4.85382 13.773 4.22703C13.1462 3.60023 12.4021 3.10303 11.5831 2.76381C10.7642 2.42459 9.88642 2.25 9 2.25C7.20979 2.25 5.4929 2.96116 4.22703 4.22703C2.96116 5.4929 2.25 7.20979 2.25 9C2.25 10.7902 2.96116 12.5071 4.22703 13.773C5.4929 15.0388 7.20979 15.75 9 15.75Z" strokeWidth="1.5" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}
export function Pause22(props: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" {...props}>
      <path d="M8 5V17M14 5V17" strokeWidth="2.4" strokeLinecap="round" stroke="currentColor" />
    </svg>
  )
}

export function Download15(props: IconProps) {
  return (
    <svg data-button-icon="download" width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M7.5 2.5V9.375M10.625 6.25L7.5 9.375L4.375 6.25M3.125 12.5H11.875" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Trash15(props: IconProps) {
  return (
    <svg data-button-icon="delete" width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true"
      strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" {...props}>
      <path d="M6.25 6.875V10.625M8.75 6.875V10.625M3.75 4.375L4.375 12.5H10.625L11.25 4.375" />
      <path data-moving-part="" d="M2.5 4.375H12.5M5.625 4.375V2.5H9.375V4.375" />
    </svg>
  )
}

export function Pen14(props: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" {...props}>
      <path d="M7 11.6667H12.25M9.625 2.04167C9.85706 1.8096 10.1718 1.67923 10.5 1.67923C10.8282 1.67923 11.1429 1.8096 11.375 2.04167C11.6071 2.27373 11.7374 2.58848 11.7374 2.91667C11.7374 3.24486 11.6071 3.5596 11.375 3.79167L4.08333 11.0833L1.75 11.6667L2.33333 9.33333L9.625 2.04167Z" strokeWidth="1.10833" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function ImagePlaceholder34(props: IconProps) {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true" {...props}>
      <path d="M5.66667 22.6667L12.75 15.5833L18.4167 21.25L22.6667 17L28.3333 22.6667M21.25 12.75H21.2642M5.66667 5.66667H28.3333V28.3333H5.66667V5.66667Z" strokeWidth="1.98333" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Spark18(props: IconProps) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" {...props}>
      <path d="M9 2.25L10.425 6.075L14.25 7.5L10.425 8.925L9 12.75L7.575 8.925L3.75 7.5L7.575 6.075L9 2.25Z" strokeWidth="1.425" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function Chevron15(props: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
      <path d="M3.75 5.625L7.5 9.375L11.25 5.625" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

export function External12(props: IconProps) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M6.5 2H10V5.5M10 2L5.5 6.5M8.5 7V10H2V3.5H5" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
    </svg>
  )
}

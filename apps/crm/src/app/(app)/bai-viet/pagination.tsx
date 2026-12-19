import Link from 'next/link'
import { href, number, value, type Params } from '@/components/articles/format'
import styles from './list.module.css'

function pageNumbers(page: number, last: number) {
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  if (page <= 4) return [1, 2, 3, 4, 5, null, last]
  if (page >= last - 3) return [1, null, last - 4, last - 3, last - 2, last - 1, last]
  return [1, null, page - 1, page, page + 1, null, last]
}

export function ArticlePagination({ page, pageSize, total, params }: {
  page: number, pageSize: number, total: number, params: Params
}) {
  const start = (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)
  return <nav className={styles.pagination} aria-label="Phân trang bài viết">
    <span>{number(start)}–{number(end)} trên {number(total)} {value(params.group) === '1' ? 'nhóm bài' : 'bài viết'}</span>
    <div className={styles.pages} data-button-group>
      {pageNumbers(page, Math.ceil(total / pageSize)).map((n, index) => n == null
        ? <span key={'gap' + index} aria-hidden="true">…</span>
        : n === page
          ? <span key={n} aria-current="page"><span className="visually-hidden">Trang </span>{number(n)}</span>
          : <Link key={n} href={href('/bai-viet', params, { page: n === 1 ? '' : String(n) })} aria-label={'Trang ' + number(n)}>
            {number(n)}
          </Link>)}
    </div>
  </nav>
}

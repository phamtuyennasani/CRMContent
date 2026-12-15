export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { runtime } = await import('./server/runtime')
  try {
    await runtime()
  } catch (error) {
    console.error(`\nCRM không khởi động được.\n${error instanceof Error ? error.message : String(error)}\n`)
    // Dừng hẳn ở production để trình quản lý tiến trình báo lỗi, thay vì phục vụ trang lỗi.
    if (process.env.NODE_ENV === 'production') process.exit(1)
  }
}

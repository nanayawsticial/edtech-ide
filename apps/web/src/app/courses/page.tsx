import { CoursesCatalogView } from '@/components/courses/CoursesCatalogView';
import type { Metadata } from 'next';
import { getCourseCatalog } from '@/lib/courses/catalog';

export const metadata: Metadata = { title: 'Courses' };

export const dynamic = 'force-static';

export default function CoursesPage() {
  const tracks = getCourseCatalog();

  return <CoursesCatalogView tracks={tracks} />;
}

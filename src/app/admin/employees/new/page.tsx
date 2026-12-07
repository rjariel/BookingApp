import { requireAdminPage, requireModule } from '@/lib/permissions';
import NewEmployeeForm from './NewEmployeeForm';

export default async function NewEmployeePage() {
  // Same gate as the Employees list: admin only.
  await requireModule('employees');
  await requireAdminPage();
  return <NewEmployeeForm />;
}

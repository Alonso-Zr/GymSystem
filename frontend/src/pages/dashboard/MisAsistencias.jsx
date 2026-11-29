import ClientAttendanceHistory from '../../components/ClientAttendanceHistory';
import DashboardLayout from '../../components/layout/DashboardLayout';
import '../../styles/memberships.css';

export default function MisAsistencias() {
  return (
    <DashboardLayout title="Mis Asistencias">
      <ClientAttendanceHistory />
    </DashboardLayout>
  );
}

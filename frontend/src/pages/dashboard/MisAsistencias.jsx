import { useState } from 'react';
import ClientAttendanceHistory from '../../components/ClientAttendanceHistory';
import ClientQrModal from '../../components/ClientQrModal';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import '../../styles/memberships.css';

export default function MisAsistencias() {
  const { user } = useAuth();
  const [showQrModal, setShowQrModal] = useState(false);

  return (
    <DashboardLayout title="Mis Asistencias">
      <ClientAttendanceHistory onOpenQrModal={() => setShowQrModal(true)} />
      <ClientQrModal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        user={user}
      />
    </DashboardLayout>
  );
}

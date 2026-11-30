import { useEffect, useState } from 'react';
import { membershipsApi } from '../../api/membershipsApi';
import { plansApi } from '../../api/plansApi';
import CashPaymentModal from '../../components/CashPaymentModal';
import Loader from '../../components/common/Loader';
import DashboardLayout from '../../components/layout/DashboardLayout';
import PaymentSuccessModal from '../../components/PaymentSuccessModal';

export default function CobroEfectivo() {
  const [plans, setPlans] = useState([]);
  const [memberships, setMemberships] = useState([]);
  const [loading, setLoading] = useState(true);
  const [successPaymentData, setSuccessPaymentData] = useState(null);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [membershipsRes, plansRes] = await Promise.all([
        membershipsApi.getAllMemberships().catch(() => ({ memberships: [] })),
        plansApi.getPlans().catch(() => ({ plans: [] })),
      ]);
      setMemberships(membershipsRes?.memberships || []);
      setPlans(plansRes?.plans || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  return (
    <DashboardLayout title="Cobro en Efectivo">
      <div style={{ padding: '0.5rem 0 2rem' }}>
        {loading ? (
          <div style={{ padding: '40px 0' }}>
            <Loader text="Cargando planes y membresías..." />
          </div>
        ) : (
          <CashPaymentModal
            isOpen
            inline
            plans={plans}
            memberships={memberships}
            onSuccess={(data) => {
              fetchData();
              setSuccessPaymentData(data);
            }}
          />
        )}
      </div>

      <PaymentSuccessModal
        isOpen={Boolean(successPaymentData)}
        onClose={() => setSuccessPaymentData(null)}
        data={successPaymentData}
      />
    </DashboardLayout>
  );
}

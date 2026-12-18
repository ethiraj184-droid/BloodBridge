import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function ProtectedRoute({ allowedRoles, children }) {
  const { isAuthenticated, user } = useAuth();

  if (!isAuthenticated) {
    return <Navigate to="/auth?reason=auth_required" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user?.role)) {
    return (
      <div className="container section">
        <div className="alert alert-error">
          <strong>Access Denied (403):</strong> Your account role ({user?.role}) does not have
          permission to view this page.
        </div>
      </div>
    );
  }

  return children;
}

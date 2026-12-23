"use client";

import React, { useState, useEffect } from "react";
import { Sidebar, NavTab } from "@/components/Sidebar";
import { Header } from "@/components/Header";
import { DashboardView } from "@/components/DashboardView";
import { TransactionsView } from "@/components/TransactionsView";
import { InvoicingView } from "@/components/InvoicingView";
import { CategoriesView } from "@/components/CategoriesView";
import { StatementUploadView } from "@/components/StatementUploadView";
import { ReportsView } from "@/components/ReportsView";
import { SettingsView } from "@/components/SettingsView";
import { withBasePath } from "@/lib/basePath";

export default function Home() {
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [searchQuery, setSearchQuery] = useState("");
  const [statementFilter, setStatementFilter] = useState<{ id: string; fileName: string } | null>(null);
  const [initialCategoryFilter, setInitialCategoryFilter] = useState<string>("All");
  const [isOpenMobile, setIsOpenMobile] = useState(false);
  const [isAccountant, setIsAccountant] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [authChecking, setAuthChecking] = useState(true);
  const [organizationId, setOrganizationId] = useState("");
  const [organizationName, setOrganizationName] = useState("CS Agil Finance");
  const [availableWorkspaces, setAvailableWorkspaces] = useState<Array<{ id: string; name: string; role: string }>>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab") as NavTab | null;
    if (
      tabParam &&
      ["dashboard", "transactions", "invoicing", "categories", "rules", "upload", "reports", "settings"].includes(
        tabParam
      )
    ) {
      setActiveTab(tabParam);
    }

    async function checkAuth() {
      try {
        const res = await fetch(withBasePath("/api/auth/me"));
        if (res.status === 401) {
          window.location.href = withBasePath("/login");
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated) {
            setIsAccountant(data.isAccountant);
            setUserEmail(data.email);
            setOrganizationId(data.organizationId || "");
            setOrganizationName(data.organizationName || "CS Agil Finance");
            setAvailableWorkspaces(data.availableWorkspaces || []);
          } else {
            window.location.href = withBasePath("/login");
            return;
          }
        }
      } catch (err) {
        console.error("Failed to fetch auth session:", err);
      } finally {
        setAuthChecking(false);
      }
    }
    checkAuth();
  }, []);

  const handleSearchSubmit = (q: string) => {
    setSearchQuery(q);
    setActiveTab("transactions");
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#fdfdf9] flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#2f5c40] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-[#78897d]">Loading CS Agil Finance...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fdfdf9] flex">
      {/* Sidebar Navigation */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isAccountant={isAccountant}
        userEmail={userEmail}
        isOpenMobile={isOpenMobile}
        setIsOpenMobile={setIsOpenMobile}
      />

      {/* Main App Container */}
      <div className="flex-1 flex flex-col md:pl-64 min-w-0 transition-all">
        {/* Sticky Header with Search and Language Toggle */}
        <Header
          activeTab={activeTab}
          onOpenMobileMenu={() => setIsOpenMobile(true)}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          onSearchSubmit={handleSearchSubmit}
          isAccountant={isAccountant}
          organizationName={organizationName}
          currentOrganizationId={organizationId}
          availableWorkspaces={availableWorkspaces}
        />

        {/* Dynamic Tab Content Area */}
        <main className="flex-1 p-4 md:p-8 max-w-7xl w-full mx-auto">
          {activeTab === "dashboard" && (
            <DashboardView
              setActiveTab={setActiveTab}
              isAccountant={isAccountant}
            />
          )}

          {activeTab === "transactions" && (
            <TransactionsView
              isAccountant={isAccountant}
              initialSearchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              initialCategoryFilter={initialCategoryFilter}
              statementFilter={statementFilter}
              onSelectStatementFilter={(stmt) => setStatementFilter(stmt)}
              onClearStatementFilter={() => setStatementFilter(null)}
            />
          )}

          {activeTab === "invoicing" && (
            <InvoicingView isAccountant={isAccountant} />
          )}

          {activeTab === "categories" && (
            <CategoriesView
              key="categories"
              isAccountant={isAccountant}
              defaultSubTab="categories"
              onViewTransactionsForCategory={(catId) => {
                setStatementFilter(null);
                setInitialCategoryFilter(catId);
                setActiveTab("transactions");
              }}
            />
          )}

          {activeTab === "rules" && (
            <CategoriesView
              key="rules"
              isAccountant={isAccountant}
              defaultSubTab="rules"
              onViewTransactionsForCategory={(catId) => {
                setStatementFilter(null);
                setInitialCategoryFilter(catId);
                setActiveTab("transactions");
              }}
            />
          )}

          {activeTab === "upload" && (
            <StatementUploadView
              isAccountant={isAccountant}
              onViewTransactionsForStatement={(stmt) => {
                setStatementFilter(stmt);
                setActiveTab("transactions");
              }}
            />
          )}

          {activeTab === "reports" && <ReportsView />}

          {activeTab === "settings" && (
            <SettingsView isAccountant={isAccountant} />
          )}
        </main>
      </div>
    </div>
  );
}

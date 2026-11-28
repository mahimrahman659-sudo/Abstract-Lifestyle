import type { Metadata } from "next";
import { BusinessGrowthAnalytics } from "@/components/admin/BusinessGrowthAnalytics";

export const metadata: Metadata = {
  title: "Business Growth Analytics",
};

export default function AdminAnalyticsPage() {
  return <BusinessGrowthAnalytics />;
}

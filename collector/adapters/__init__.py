# -*- coding: utf-8 -*-
"""采集适配器注册表。"""

from . import apple, aws_cn, azure_rss, flashduty, gcloud, opencode, slack, statuspage, tencent, xai

ADAPTERS = {
    "statuspage": statuspage.collect,
    "slack": slack.collect,
    "azure_rss": azure_rss.collect,
    "gcloud": gcloud.collect,
    "flashduty": flashduty.collect,
    "xai": xai.collect,
    "opencode": opencode.collect,
    "tencent": tencent.collect,
    "apple": apple.collect,
    "aws_cn": aws_cn.collect,
}


class UnavailableAdapter(Exception):
    """来源没有公开数据接口。"""


def get(adapter):
    fn = ADAPTERS.get(adapter)
    if fn is None:
        raise UnavailableAdapter("未实现的适配器: %s" % adapter)
    return fn